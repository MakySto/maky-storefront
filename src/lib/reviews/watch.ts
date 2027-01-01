import "server-only";
import { type FitmentDataset } from "@/lib/fitment/contract";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import {
	cmsRevision,
	readPublicChanges,
	readPublicSettings,
	reviewsCommand,
	type ReviewsOutcome,
} from "./client";
import { REVISION } from "./contract/schema";
import { type ResponseQuestionsBases } from "./contract/types.generated";
import { fitIn } from "./fit-basis";
import { reviewMarketSlugs } from "./market-list";
import { reviewsMarket } from "./markets";
import { REVIEW_NUMBERS_TAG, REVIEW_SETTINGS_TAG, reviewEventTags } from "./tags";

/**
 * What this process looks after by itself, whether an event of the CMS arrives or not.
 *
 * An event can get lost: the site restarts, the network fails, or it reaches the other of two processes during a
 * deploy. So once a minute each process asks what has changed since it last asked and drops exactly those
 * copies. The place in that list is remembered only once they are dropped. A process that has just started, and
 * a CMS that says its list no longer follows on (a database put back from a backup), drop everything.
 *
 * It also tells the CMS about answers whose fitment rows have changed, so that an answer nobody happens to be
 * looking at does not stay on the web.
 */

/** Pages of changes read at one go; the rest waits for the next minute. */
const PAGES_AT_ONCE = 20;
/** The rows are compared this often, and at once when CFM has published others. */
const BASES_EVERY_MS = 10 * 60_000;
const BASES_ON_PAGE = 500;
const BASES_PAGES = 20;

interface Seen {
	/** Where the list of changes was read to. No entry: this process has not read it yet. */
	readonly after: Map<string, string | null>;
	/** The switches as they were last time. */
	readonly settings: Map<string, string>;
	bases: { readonly at: number; readonly dataset: string } | null;
}
const SEEN = Symbol.for("maky.reviews.watch");
const scope = globalThis as typeof globalThis & { [SEEN]?: Seen };
const seen = (): Seen => (scope[SEEN] ??= { after: new Map(), settings: new Map(), bases: null });

/** For tests only: a process that has just started. */
export const forgetWatch = (): void => void delete scope[SEEN];

/** The tags to drop. `remember` is called once they are gone. */
export interface Changed {
	readonly tags: readonly string[];
	readonly remember: () => void;
}

async function changedIn(market: string): Promise<Changed> {
	const { after, settings } = seen();
	const tags = new Set<string>();
	const notes: Array<() => void> = [];
	const all = () => {
		tags.add(REVIEW_NUMBERS_TAG);
		tags.add(REVIEW_SETTINGS_TAG);
	};

	const read = await readPublicSettings(market);
	if (read.status === "ok") {
		const now = JSON.stringify(read.value.capabilities);
		if (settings.get(market) !== now) {
			tags.add(REVIEW_SETTINGS_TAG);
			notes.push(() => settings.set(market, now));
		}
	}

	// An older CMS keeps no such list. Its events and the short life of every copy are all there is.
	if ((await cmsRevision()) === REVISION) {
		let place = after.get(market) ?? null;
		if (!after.has(market)) all();
		for (let page = 0; page < PAGES_AT_ONCE; page += 1) {
			const answer = await readPublicChanges(market, place);
			if (answer.status !== "ok") break;
			const { cursor, more, questions, state, subjects } = answer.value;
			if (state === "reset") all();
			else if (subjects.length + questions.length > 0) {
				for (const tag of reviewEventTags({ market, subjects, questions })) tags.add(tag);
			}
			const stands = cursor === place;
			place = cursor;
			notes.push(() => after.set(market, cursor));
			if (!more || stands) break;
		}
	}
	return { tags: [...tags], remember: () => notes.forEach((note) => note()) };
}

/** One look at every market that has ratings switched on here. */
export async function whatChanged(): Promise<Changed> {
	const markets = reviewMarketSlugs().flatMap((slug) => reviewsMarket(slug)?.code ?? []);
	const all: Changed[] = [];
	for (const market of markets) all.push(await changedIn(market));
	return {
		tags: [...new Set(all.flatMap(({ tags }) => tags))],
		remember: () => all.forEach(({ remember }) => remember()),
	};
}

/**
 * Compares what the published answers about fit stand on with the rows this process serves, and reports every
 * difference. Data that cannot be read are not a difference. Returns how many were reported.
 */
export async function compareBases(now: number = Date.now()): Promise<number> {
	if (reviewMarketSlugs().length === 0 || (await cmsRevision()) !== REVISION) return 0;
	const { dataset } = await loadFitmentDataset();
	if (!dataset) return 0;
	const known = seen().bases;
	if (known && known.dataset === dataset.datasetVersion && now - known.at < BASES_EVERY_MS) return 0;

	let told = 0;
	let cursor: string | null = null;
	for (let page = 0; page < BASES_PAGES; page += 1) {
		const answer: ReviewsOutcome<ResponseQuestionsBases> = await reviewsCommand("questions/bases", {
			cursor,
			limit: BASES_ON_PAGE,
		});
		if (answer.status !== "ok") return told;
		for (const base of answer.value.items) {
			const current = currentBasis(dataset, base, now);
			if (current === undefined || current === base.basisVersion) continue;
			const report = { basisVersion: current, variantId: base.variantId };
			if ((await reviewsCommand("questions/basis-changed", report)).status !== "ok") return told;
			told += 1;
		}
		cursor = answer.value.next;
		if (!cursor) break;
	}
	seen().bases = { at: now, dataset: dataset.datasetVersion };
	return told;
}

/** The version of the rows, `null` when nothing is documented any more, `undefined` when nobody can say. */
function currentBasis(
	dataset: FitmentDataset,
	product: { productId: string; variantId: string },
	now: number,
): string | null | undefined {
	const fit = fitIn(dataset, product, now);
	return fit.state === "rows" ? fit.version : fit.state === "none" ? null : undefined;
}
