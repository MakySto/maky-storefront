import type { ProductListItemFragment } from "@/gql/graphql";
import { runDetached } from "@/lib/async/detached";
import { answered, type CachedRead } from "@/lib/cache-fault";
import { inBatch } from "@/lib/revalidate-load";

/**
 * The homepage's shelves, kept in the process and read again BEFORE they run out.
 *
 * ## Why not `"use cache"`
 *
 * They were entries of the `hours` profile. Next's in-memory store drops such an entry the moment its hour is
 * up, so once an hour in every market, and after every restart, one visitor waited for all six shelves, one
 * Saleor query after another. On the live log of 15 to 22 December 2026 that was 56 shelf reads an hour (0.95 s
 * each on average), and 61 times a shelf ran into its deadline and was missing from the page for minutes.
 * Nothing can refresh such an entry early: a background read cannot write into it.
 *
 * Here a shelf that is `REFRESH_AFTER_MS` old is read again behind the visitors' backs (`startShelfKeeper`),
 * one query at a time for the whole process, while the old answer still stands. A read that fails is tried
 * again after a pause, and the old answer is used until its hour is up, never longer: `MAX_AGE_MS` is the age
 * a price on the homepage could have before, and it counts from when the read STARTED.
 *
 * ## A change Saleor announces
 *
 * `/api/revalidate` names the product; `shelvesTouchedBy` says which shelves it can be on, and only those are
 * expired. An expired answer is gone at once: the next visitor reads a new one, unless the keeper was first,
 * which it is where somebody has been on the homepage lately, unless changes keep coming (`REREAD_EVERY_MS`).
 * An answer that was still on its way when the shelf expired is not kept, whenever it lands.
 *
 * The state is on `globalThis`: the page, the webhook route and the boot code are separate module graphs of
 * one process (`@/lib/async/detached`). It is empty after a restart, and a page can always read for itself.
 */

/** The oldest answer a visitor may see. What the `hours` profile allowed before. */
export const MAX_AGE_MS = 60 * 60_000;
/** The keeper reads a shelf again at this age. The quarter of an hour left covers several failed tries. */
export const REFRESH_AFTER_MS = 45 * 60_000;
/**
 * What a process read in its first minutes is read once more after this long. A deploy runs two processes side by
 * side and moves the customers from one to the other; a change announced meanwhile reaches only the one they are
 * on, and the other, which read its shelves at boot, would show the old price until their usual refresh.
 */
export const SETTLED_AFTER_MS = 15 * 60_000;
/** A shelf that failed with a visitor waiting is left out, without asking, for this long. */
const FAULT_MS = 2 * 60_000;
/** After a failed read the keeper leaves Saleor alone for this long. */
const KEEPER_PAUSE_MS = 2 * 60_000;
/** An expired shelf is read again at once only where a homepage showed it this recently. */
const ACTIVE_MS = 30 * 60_000;
/**
 * And in the long run only this often. Products written one by one expire a shelf again and again, each time for a
 * new answer that nobody may see; in between it is read for a visitor who asks for it, and for him only. Two reads
 * may follow each other: one saved product is often two expiries, at once and at the end of the webhook's window.
 */
const REREAD_EVERY_MS = 5 * 60_000;
/**
 * A shelf no homepage has shown for this long is left to run out: of a category the market does not sell, or of a
 * market where the owner's collection has taken the shelves' place.
 */
const UNUSED_MS = 6 * 60 * 60_000;
const KEEPER_TICK_MS = 30_000;

/** The homepage categories that are not a shelf here: the roof-rack sets are each made for one car. */
export const FEATURED_SKIPPED_CATEGORIES: ReadonlySet<string> = new Set(["stresne-nosice"]);

export type FeaturedProduct = ProductListItemFragment;

/** What one shelf read found. */
export interface ShelfAnswer {
	/** The products the shelf shows. */
	readonly products: readonly FeaturedProduct[];
	/** The base slugs of all products they were chosen from, and the base slugs of those products' categories. */
	readonly candidates: ReadonlySet<string>;
	/** The Saleor ids of the same products, which a product keeps when its slug changes. */
	readonly ids: ReadonlySet<string>;
	readonly categories: ReadonlySet<string>;
}

/** Base slug to Saleor id. */
export type CategoryIds = Readonly<Record<string, string>>;

export type ShelfReader = (channel: string, slug: string) => Promise<CachedRead<ShelfAnswer>>;

/**
 * How a read ended. `null`: a change was announced while it was on its way, and what it brought, an answer or a
 * fault, may be older than the change. Nobody is given it.
 */
type ReadEnd = CachedRead<ShelfAnswer> | null;

interface Loading {
	readonly end: Promise<ReadEnd>;
	/** Products announced as changed while this read was on its way, by slug and by id. */
	readonly announced: Set<string>;
}

interface Shelf {
	readonly channel: string;
	readonly slug: string;
	kept: { readonly answer: ShelfAnswer; readonly readAt: number } | null;
	loading: Loading | null;
	/** When a read was last started, whoever started it. 0 since it expired: it goes first. */
	triedAt: number;
	/** The time the keeper's reads after a change have used up, at `REREAD_EVERY_MS` each. */
	rereadUntil: number;
	/** When a homepage last showed it, and when somebody last wanted it: a homepage, or the boot code. */
	shownAt: number;
	wantedAt: number;
	/** Set by a read a visitor waited for in vain. */
	fault: { readonly message: string; readonly at: number } | null;
}

interface State {
	readonly shelves: Map<string, Shelf>;
	/** The Saleor ids of the shelves' categories, which are the same in every market. */
	ids: { readonly answer: Promise<CachedRead<CategoryIds>>; readonly at: number; failed: boolean } | null;
	/** Starts a pass of the keeper now. Null where no keeper runs (development, a test, switched off). */
	wake: (() => void) | null;
}

const STATE = Symbol.for("maky.homepage-shelves");

function state(): State {
	const scope = globalThis as typeof globalThis & { [STATE]?: State };
	return (scope[STATE] ??= { shelves: new Map(), ids: null, wake: null });
}

function shelfOf(channel: string, slug: string): Shelf {
	const { shelves } = state();
	const key = `${channel}/${slug}`;
	let shelf = shelves.get(key);
	if (!shelf) {
		shelf = {
			channel,
			slug,
			kept: null,
			loading: null,
			triedAt: 0,
			rereadUntil: 0,
			shownAt: 0,
			wantedAt: 0,
			fault: null,
		};
		shelves.set(key, shelf);
	}
	return shelf;
}

const holds = (shelf: Shelf, now: number) => shelf.kept !== null && now - shelf.kept.readAt < MAX_AGE_MS;

/** Joins the read on its way, or starts one. Outside the render that asks for it, so any visitor may join. */
function load(shelf: Shelf, read: ShelfReader): Promise<ReadEnd> {
	if (shelf.loading) return shelf.loading.end;
	const readAt = (shelf.triedAt = Date.now());
	const announced = new Set<string>();
	const end = runDetached(() => read(shelf.channel, shelf.slug))
		.catch(
			(error: unknown): CachedRead<ShelfAnswer> => ({
				ok: false,
				message: error instanceof Error ? error.message : String(error),
			}),
		)
		.then((result): ReadEnd => {
			// Expired meanwhile, and a newer read may be under way.
			if (shelf.loading !== loading) return null;
			shelf.loading = null;
			if (!result.ok) return result;
			// A product that changed during the read turns out to be on this shelf.
			const { candidates, ids } = result.value;
			if ([...announced].some((name) => candidates.has(name) || ids.has(name))) {
				expire(shelf);
				return null;
			}
			shelf.fault = null;
			shelf.kept = { answer: result.value, readAt };
			return result;
		});
	const loading: Loading = { end, announced };
	shelf.loading = loading;
	return end;
}

function expire(shelf: Shelf): void {
	shelf.kept = null;
	shelf.loading = null;
	shelf.fault = null;
	shelf.triedAt = 0;
}

/** Whether a visitor gets this shelf without waiting for Saleor. */
export function isShelfKept(channel: string, slug: string): boolean {
	return holds(shelfOf(channel, slug), Date.now());
}

/**
 * One shelf for a visitor: what is kept, or a read he waits for. A read that a change has overtaken is made once
 * more for everybody who waits for it, those who came before the change included; overtaken twice, the shelf is
 * left out. Only a fault of the newest read is remembered, for two minutes.
 */
export async function readShelf(
	channel: string,
	slug: string,
	read: ShelfReader,
): Promise<CachedRead<readonly FeaturedProduct[]>> {
	const shelf = shelfOf(channel, slug);
	for (let attempt = 0; attempt < 2; attempt++) {
		const now = Date.now();
		if (holds(shelf, now)) return answered(shelf.kept!.answer.products);
		if (shelf.fault && now - shelf.fault.at < FAULT_MS) return { ok: false, message: shelf.fault.message };
		const end = await load(shelf, read);
		if (end?.ok) return answered(end.value.products);
		if (end) {
			shelf.fault = { message: end.message, at: Date.now() };
			return end;
		}
	}
	return { ok: false, message: "changed while it was read" };
}

/** When the read of what is kept of this shelf was started: of two shelves, the later one knows better. */
export function shelfReadAt(channel: string, slug: string): number {
	return shelfOf(channel, slug).kept?.readAt ?? 0;
}

/** Somebody opened this market's homepage, which shows these shelves. */
export function noteHomepageVisit(channel: string, slugs: readonly string[]): void {
	const now = Date.now();
	for (const slug of slugs) {
		const shelf = shelfOf(channel, slug);
		shelf.shownAt = shelf.wantedAt = now;
	}
}

/** The category ids: read once an hour for all markets together. A failed read is remembered like a shelf's. */
export function categoryIds(read: () => Promise<CachedRead<CategoryIds>>): Promise<CachedRead<CategoryIds>> {
	const shared = state();
	const now = Date.now();
	if (shared.ids && now - shared.ids.at < (shared.ids.failed ? FAULT_MS : MAX_AGE_MS))
		return shared.ids.answer;
	const ids: NonNullable<State["ids"]> = {
		answer: read().then((result) => {
			ids.failed = !result.ok;
			return result;
		}),
		at: now,
		failed: false,
	};
	shared.ids = ids;
	return ids.answer;
}

/** A category changed: which id a shelf reads has to be asked again. */
export function forgetCategoryIds(): void {
	state().ids = null;
}

export interface AnnouncedProduct {
	/** Its base slug, and the one it had before, where the event says. */
	readonly slugs: readonly string[];
	/** Its Saleor id, which finds the shelf it has left where the slug has changed as well. */
	readonly id?: string;
	/** Only its translation changed. Such an event names no category, and it is half of what a catalogue write sends. */
	readonly translationOnly?: boolean;
	readonly categorySlug?: string;
	readonly parentCategorySlug?: string;
}

/**
 * The shelves of one market a changed product can be on: those of its category, and those that hold it now (it may
 * have just left their category). Where the event does not say enough to place the product, all of them.
 *
 * A translation decides whether and how a product is shown, but not which sixty a shelf chooses from, and those are
 * known with the untranslated ones among them: it touches the shelf that holds the product, if any.
 */
export function shelvesTouchedBy(channel: string, product: AnnouncedProduct): string[] {
	const shelves = [...state().shelves.values()].filter((shelf) => shelf.channel === channel);
	const { id, slugs, categorySlug, parentCategorySlug } = product;
	for (const { loading } of shelves) {
		for (const slug of slugs) loading?.announced.add(slug);
		if (id) loading?.announced.add(id);
	}
	const onShelf = ({ kept }: Shelf) =>
		slugs.some((slug) => kept?.answer.candidates.has(slug)) || (!!id && !!kept?.answer.ids.has(id));
	const inCategory = (shelf: Shelf) =>
		shelf.slug === categorySlug ||
		shelf.slug === parentCategorySlug ||
		(categorySlug !== undefined && shelf.kept?.answer.categories.has(categorySlug) === true);
	const elsewhere = [categorySlug, parentCategorySlug].some(
		(slug) => slug !== undefined && FEATURED_SKIPPED_CATEGORIES.has(slug),
	);
	const named = slugs.length > 0 || !!id;
	if (product.translationOnly && named) return shelves.filter(onShelf).map((shelf) => shelf.slug);
	const placed = slugs.length > 0 && (elsewhere || shelves.some(inCategory));
	return shelves.filter((shelf) => !placed || inCategory(shelf) || onShelf(shelf)).map((shelf) => shelf.slug);
}

/** Every shelf the process knows of in this market. */
export function shelvesOf(channel: string): string[] {
	return [...state().shelves.values()]
		.filter((shelf) => shelf.channel === channel)
		.map((shelf) => shelf.slug);
}

/** Takes one shelf's answer out of use, the one on its way included. */
export function expireShelf(channel: string, slug: string): void {
	const { shelves, wake } = state();
	const shelf = shelves.get(`${channel}/${slug}`);
	if (!shelf) return;
	expire(shelf);
	wake?.();
}

/** Reads the given shelves one after another, unless they are held. Stops at the first failure and says so. */
export async function fillShelves(
	channel: string,
	slugs: readonly string[],
	read: ShelfReader,
): Promise<CachedRead<number>> {
	let filled = 0;
	for (const slug of slugs) {
		const shelf = shelfOf(channel, slug);
		shelf.wantedAt = Date.now();
		if (holds(shelf, shelf.wantedAt)) continue;
		const end = await load(shelf, read);
		if (end && !end.ok) return end;
		// Overtaken by a change: left to the first visitor, or to the keeper once there is one.
		if (end) filled += 1;
	}
	return answered(filled);
}

/**
 * The shelf the keeper should read next, or null: of those that are due the one tried longest ago, so that
 * one shelf that keeps failing does not hold back the others. Due is a shelf of `REFRESH_AFTER_MS`, one that was
 * read before `settledAt` once that has passed, and one that is missing (expired by an event, or not reached in
 * time) where a homepage showed it lately. One that keeps expiring is due every `REREAD_EVERY_MS`, and none that
 * is missing is while a catalogue write is running (`@/lib/revalidate-load`): every one of its thousands of events
 * would ask for them again.
 */
function nextDue(now: number, settledAt: number): Shelf | null {
	const batch = inBatch(now);
	let next: Shelf | null = null;
	const old = (readAt: number) =>
		now - readAt >= REFRESH_AFTER_MS || (readAt < settledAt && now >= settledAt);
	for (const shelf of state().shelves.values()) {
		if (shelf.loading) continue;
		const due = shelf.kept
			? old(shelf.kept.readAt) && now - shelf.wantedAt < UNUSED_MS
			: !batch &&
				now - shelf.shownAt < ACTIVE_MS &&
				(shelf.triedAt > 0 || shelf.rereadUntil <= now + REREAD_EVERY_MS);
		if (due && (!next || shelf.triedAt < next.triedAt)) next = shelf;
	}
	return next;
}

/**
 * Keeps the shelves from running out, for as long as the process lives. One query at a time in all markets
 * together; after a failure a pause. Call it once, from `src/instrumentation.ts`. Returns the way to stop it.
 */
export function startShelfKeeper(read: ShelfReader): () => void {
	let running = false;
	let quietUntil = 0;
	const settledAt = Date.now() + SETTLED_AFTER_MS;
	const pass = async () => {
		if (running) return;
		running = true;
		try {
			for (;;) {
				const now = Date.now();
				const shelf = now < quietUntil ? null : nextDue(now, settledAt);
				if (!shelf) return;
				if (shelf.triedAt === 0) shelf.rereadUntil = Math.max(shelf.rereadUntil, now) + REREAD_EVERY_MS;
				const end = await load(shelf, read);
				if (end && !end.ok) {
					quietUntil = Date.now() + KEEPER_PAUSE_MS;
					console.warn(
						`[homepage-shelves] ${shelf.channel}/${shelf.slug} not refreshed: ${end.message}` +
							(shelf.kept ? "; the earlier answer stays for now" : ""),
					);
				}
			}
		} finally {
			running = false;
		}
	};
	const wake = () => runDetached(() => void pass());
	state().wake = wake;
	const timer = setInterval(wake, KEEPER_TICK_MS);
	timer.unref?.();
	return () => {
		clearInterval(timer);
		if (state().wake === wake) state().wake = null;
	};
}

/** For tests. */
export function __forgetShelves(): void {
	delete (globalThis as typeof globalThis & { [STATE]?: State })[STATE];
}
