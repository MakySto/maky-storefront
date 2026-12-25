import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answered, type CachedRead } from "@/lib/cache-fault";
import { BATCH_EVENTS_PER_MINUTE, __resetRevalidateLoad, noteRevalidateArrival } from "@/lib/revalidate-load";
import {
	MAX_AGE_MS,
	REFRESH_AFTER_MS,
	SETTLED_AFTER_MS,
	__forgetShelves,
	categoryIds,
	expireShelf,
	fillShelves,
	forgetCategoryIds,
	noteHomepageVisit,
	readShelf,
	shelvesTouchedBy,
	startShelfKeeper,
	type FeaturedProduct,
	type ShelfAnswer,
	type ShelfReader,
} from "./shelf-store";

const MINUTE = 60_000;
const SK = "sk-eur";
const DE = "de-eur";

/** An answer of one product, named after its price so that a test can tell an old one from a new one. */
const answer = (price: string, more: Partial<ShelfAnswer> = {}): ShelfAnswer => ({
	products: [{ id: price } as FeaturedProduct],
	candidates: new Set(["box"]),
	ids: new Set(),
	categories: new Set(["stresne-boxy"]),
	...more,
});
const fault = { ok: false, message: "timeout" } as const;

/** Saleor, one call at a time: what was asked, and what is on its way. */
let asked: string[] = [];
let open: { key: string; settle: (result: CachedRead<ShelfAnswer>) => void }[] = [];
const slow = (channel: string, slug: string) =>
	new Promise<CachedRead<ShelfAnswer>>((settle) => {
		asked.push(`${channel}/${slug}`);
		open.push({ key: `${channel}/${slug}`, settle });
	});
let price = 0;
const quick = async (channel: string, slug: string): Promise<CachedRead<ShelfAnswer>> => {
	asked.push(`${channel}/${slug}`);
	return answered(answer(`${++price}`, { candidates: new Set([`${slug}-1`]), categories: new Set([slug]) }));
};
const shown = async (channel: string, slug: string, read = quick) => {
	const result = await readShelf(channel, slug, read);
	return result.ok ? result.value.map((product) => product.id) : result.message;
};

let stop: (() => void) | undefined;

beforeEach(() => {
	vi.useFakeTimers({ now: Date.UTC(2026, 11, 22, 12) });
	__forgetShelves();
	__resetRevalidateLoad();
	asked = [];
	open = [];
	price = 0;
	vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
	stop?.();
	stop = undefined;
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("a visitor", () => {
	it("gets what is kept, for an hour counted from when the read started", async () => {
		const first = readShelf(SK, "stresne-boxy", slow);
		await vi.advanceTimersByTimeAsync(4_000);
		open[0]!.settle(answered(answer("old")));
		await first;

		await vi.advanceTimersByTimeAsync(MAX_AGE_MS - 4_001);
		expect(await shown(SK, "stresne-boxy")).toEqual(["old"]);
		await vi.advanceTimersByTimeAsync(1);
		expect(await shown(SK, "stresne-boxy")).toEqual(["1"]);
		expect(asked).toHaveLength(2);
	});

	it("shares one read with everybody who came meanwhile", async () => {
		const visits = [1, 2, 3].map(() => readShelf(SK, "stresne-boxy", slow));
		expect(asked).toHaveLength(1);
		open[0]!.settle(answered(answer("a")));
		expect((await Promise.all(visits)).every((result) => result.ok)).toBe(true);
	});

	it("does not ask again for two minutes after a fault, and never takes a fault for an empty shelf", async () => {
		const failing = vi.fn(async () => fault);
		expect(await shown(SK, "stresne-boxy", failing)).toBe("timeout");
		await vi.advanceTimersByTimeAsync(2 * MINUTE - 1);
		expect(await shown(SK, "stresne-boxy", failing)).toBe("timeout");
		expect(failing).toHaveBeenCalledOnce();
		await vi.advanceTimersByTimeAsync(1);
		expect(await shown(SK, "stresne-boxy")).toEqual(["1"]);
	});

	it("is told of a reader that threw like of any other fault", async () => {
		expect(await shown(SK, "stresne-boxy", () => Promise.reject(new Error("socket")))).toBe("socket");
	});
});

describe("an announced change", () => {
	beforeEach(async () => {
		for (const channel of [SK, DE]) {
			await fillShelves(channel, ["stresne-boxy", "nosice-bicyklov", "autochladnicky"], quick);
		}
		asked = [];
	});

	it("touches the shelf of the product's category, or of the category above it", () => {
		const product = { slugs: ["new"] };
		expect(shelvesTouchedBy(SK, { ...product, categorySlug: "stresne-boxy" })).toEqual(["stresne-boxy"]);
		expect(
			shelvesTouchedBy(SK, {
				...product,
				categorySlug: "nosice-bicyklov-na-strechu",
				parentCategorySlug: "nosice-bicyklov",
			}),
		).toEqual(["nosice-bicyklov"]);
	});

	it("touches the shelf a moved product has left as well", () => {
		expect(shelvesTouchedBy(SK, { slugs: ["autochladnicky-1"], categorySlug: "stresne-boxy" })).toEqual([
			"stresne-boxy",
			"autochladnicky",
		]);
	});

	it("knows a category deeper in the tree from the products the shelf was chosen from", async () => {
		expireShelf(SK, "nosice-bicyklov");
		await readShelf(SK, "nosice-bicyklov", async () =>
			answered(answer("x", { categories: new Set(["pro-user-fg"]) })),
		);
		expect(
			shelvesTouchedBy(SK, {
				slugs: ["new"],
				categorySlug: "pro-user-fg",
				parentCategorySlug: "nosice-bicyklov-na-tazne-zariadenie",
			}),
		).toEqual(["nosice-bicyklov"]);
	});

	it("touches nothing for a roof-rack set, which no shelf shows", () => {
		const set = {
			slugs: ["n60012"],
			categorySlug: "thule-stresne-nosice",
			parentCategorySlug: "stresne-nosice",
		};
		expect(shelvesTouchedBy(SK, set)).toEqual([]);
	});

	it.each([
		["a product without a category", { slugs: ["new"] }],
		["a category nobody has placed", { slugs: ["new"], categorySlug: "nova-kategoria" }],
		["a product nobody named", { slugs: [], categorySlug: "stresne-boxy" }],
	])("touches every shelf for %s", (_, product) => {
		expect(shelvesTouchedBy(SK, product)).toEqual(["stresne-boxy", "nosice-bicyklov", "autochladnicky"]);
	});

	it("takes the old price out of use at once, in that market and shelf only", async () => {
		expireShelf(SK, "stresne-boxy");
		expect(await shown(SK, "stresne-boxy")).toEqual(["7"]);
		expect(await shown(SK, "autochladnicky")).toEqual(["3"]);
		expect(await shown(DE, "stresne-boxy")).toEqual(["4"]);
		expect(asked).toEqual(["sk-eur/stresne-boxy"]);
	});

	it("does not keep an old answer that lands after it, nor hand it to a visitor who came after it", async () => {
		expireShelf(SK, "stresne-boxy");
		const before = readShelf(SK, "stresne-boxy", slow);
		expireShelf(SK, "stresne-boxy");
		const after = readShelf(SK, "stresne-boxy", slow);
		expect(open).toHaveLength(2);

		open[1]!.settle(answered(answer("new")));
		await after;
		open[0]!.settle(answered(answer("old")));
		await before;
		expect(await after).toMatchObject({ value: [{ id: "new" }] });
		expect(await shown(SK, "stresne-boxy")).toEqual(["new"]);
	});

	it("does not keep an answer that turns out to hold a product announced while it was on its way", async () => {
		expireShelf(SK, "stresne-boxy");
		const reading = readShelf(SK, "stresne-boxy", slow);
		// Moved to the fridges: nothing says yet that the boxes being read still hold it.
		expect(shelvesTouchedBy(SK, { slugs: ["box"], categorySlug: "autochladnicky" })).toEqual([
			"autochladnicky",
		]);
		open[0]!.settle(answered(answer("old")));
		await vi.advanceTimersByTimeAsync(0);
		// Nobody gets the old answer, not even who came before the change: it is read once more.
		open[1]!.settle(answered(answer("new")));
		expect(await reading).toMatchObject({ value: [{ id: "new" }] });
		expect(await shown(SK, "stresne-boxy")).toEqual(["new"]);
	});

	it("does not hand that answer to a visitor who joined the read after the change", async () => {
		expireShelf(SK, "stresne-boxy");
		const before = readShelf(SK, "stresne-boxy", slow);
		shelvesTouchedBy(SK, { slugs: ["box"], categorySlug: "autochladnicky" });
		const after = readShelf(SK, "stresne-boxy", slow);
		open[0]!.settle(answered(answer("old")));
		await vi.advanceTimersByTimeAsync(0);
		expect(open).toHaveLength(2);
		open[1]!.settle(answered(answer("new")));
		for (const visitor of [before, after]) expect(await visitor).toMatchObject({ value: [{ id: "new" }] });
	});

	it("leaves the shelf out for a visitor whose second read is overtaken by a change as well", async () => {
		expireShelf(SK, "stresne-boxy");
		const visitor = readShelf(SK, "stresne-boxy", slow);
		for (const read of [0, 1]) {
			expireShelf(SK, "stresne-boxy");
			open[read]!.settle(answered(answer("old")));
			await vi.advanceTimersByTimeAsync(0);
		}
		expect(await visitor).toMatchObject({ ok: false });
		expect(open).toHaveLength(2);
		// That was not a fault of Saleor's: the next visitor asks at once.
		expect(await shown(SK, "stresne-boxy")).toEqual(["7"]);
	});

	it("does not take the failure of a read it has overtaken for one of the shelf", async () => {
		expireShelf(SK, "stresne-boxy");
		const before = readShelf(SK, "stresne-boxy", slow);
		expireShelf(SK, "stresne-boxy");
		open[0]!.settle(fault);
		await vi.advanceTimersByTimeAsync(0);
		open[1]!.settle(answered(answer("new")));
		expect(await before).toMatchObject({ value: [{ id: "new" }] });
		expect(await shown(SK, "stresne-boxy")).toEqual(["new"]);
	});

	it("keeps the newer answer when the failure of an older read lands after it", async () => {
		expireShelf(SK, "stresne-boxy");
		const before = readShelf(SK, "stresne-boxy", slow);
		expireShelf(SK, "stresne-boxy");
		expect(await shown(SK, "stresne-boxy")).toEqual(["7"]);
		open[0]!.settle(fault);
		expect(await before).toMatchObject({ value: [{ id: "7" }] });
		expect(await shown(SK, "stresne-boxy")).toEqual(["7"]);
	});

	it("finds the shelf a product has left by its id, where it was renamed as well", async () => {
		await readShelf("cz-czk", "stresne-boxy", async () =>
			answered(answer("old", { candidates: new Set(["box"]), ids: new Set(["id-box"]) })),
		);
		await fillShelves("cz-czk", ["autochladnicky"], quick);
		const moved = { slugs: ["box-new"], categorySlug: "autochladnicky" };
		expect(shelvesTouchedBy("cz-czk", moved)).toEqual(["autochladnicky"]);
		expect(shelvesTouchedBy("cz-czk", { ...moved, id: "id-box" })).toEqual([
			"stresne-boxy",
			"autochladnicky",
		]);
	});
});

describe("the keeper", () => {
	/** A keeper of a process that has been up for a while. */
	const keep = async (read: ShelfReader) => {
		stop = startShelfKeeper(read);
		await vi.advanceTimersByTimeAsync(SETTLED_AFTER_MS);
	};

	it("reads once more what the process read at boot, when a change may have reached only the one before it", async () => {
		await fillShelves(SK, ["stresne-boxy"], quick);
		stop = startShelfKeeper(quick);
		await vi.advanceTimersByTimeAsync(SETTLED_AFTER_MS - 1);
		expect(await shown(SK, "stresne-boxy")).toEqual(["1"]);

		await vi.advanceTimersByTimeAsync(1);
		expect(await shown(SK, "stresne-boxy")).toEqual(["2"]);
		await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS - 1);
		expect(asked).toHaveLength(2);
	});

	it("reads a shelf again before it runs out, so that nobody waits for it", async () => {
		await keep(quick);
		await fillShelves(SK, ["stresne-boxy"], quick);
		await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS - 1);
		expect(asked).toHaveLength(1);

		await vi.advanceTimersByTimeAsync(4 * 60 * MINUTE);
		const reads = asked.length;
		expect(await shown(SK, "stresne-boxy")).not.toEqual(["1"]);
		expect(asked).toHaveLength(reads);
		// 285 minutes at one read per 45: no more often than it has to.
		expect(reads).toBeLessThanOrEqual(7);
	});

	it("leaves the old answer to the visitors while the new one is read, one shelf at a time", async () => {
		await keep(slow);
		await fillShelves(SK, ["stresne-boxy", "autochladnicky"], quick);
		await fillShelves(DE, ["stresne-boxy"], quick);
		await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS);
		expect(open.map(({ key }) => key)).toEqual(["sk-eur/stresne-boxy"]);
		expect(await shown(SK, "stresne-boxy")).toEqual(["1"]);

		open[0]!.settle(answered(answer("new")));
		await vi.advanceTimersByTimeAsync(0);
		expect(await shown(SK, "stresne-boxy")).toEqual(["new"]);
		expect(open.map(({ key }) => key)).toEqual(["sk-eur/stresne-boxy", "sk-eur/autochladnicky"]);
	});

	it("keeps the old answer through failed reads, and not a minute past its hour", async () => {
		const failing = vi.fn(async () => fault);
		await keep(failing);
		await fillShelves(SK, ["stresne-boxy"], quick);
		await vi.advanceTimersByTimeAsync(MAX_AGE_MS - 1);
		expect(await shown(SK, "stresne-boxy", failing)).toEqual(["1"]);
		// Every two minutes or so in the last quarter of the hour, not at every tick.
		expect(failing.mock.calls.length).toBeGreaterThanOrEqual(4);
		expect(failing.mock.calls.length).toBeLessThanOrEqual(8);

		await vi.advanceTimersByTimeAsync(1);
		expect(await shown(SK, "stresne-boxy", failing)).toBe("timeout");
	});

	it("does not let one failing shelf hold back the others", async () => {
		await keep((channel, slug) => (slug === "stresne-boxy" ? Promise.resolve(fault) : quick(channel, slug)));
		await fillShelves(SK, ["stresne-boxy", "nosice-bicyklov", "autochladnicky"], quick);
		asked = [];
		await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS + 5 * MINUTE);
		expect(asked).toEqual(["sk-eur/nosice-bicyklov", "sk-eur/autochladnicky"]);
	});

	it("reads an expired shelf at once where somebody was lately, and nowhere else", async () => {
		for (const channel of [SK, DE]) await fillShelves(channel, ["stresne-boxy"], quick);
		asked = [];
		stop = startShelfKeeper(quick);
		noteHomepageVisit(SK, ["stresne-boxy"]);
		for (const channel of [SK, DE]) expireShelf(channel, "stresne-boxy");
		await vi.advanceTimersByTimeAsync(0);
		expect(asked).toEqual(["sk-eur/stresne-boxy"]);
		await vi.advanceTimersByTimeAsync(5 * MINUTE);
		expect(asked).toHaveLength(1);

		noteHomepageVisit(DE, ["stresne-boxy"]);
		await vi.advanceTimersByTimeAsync(MINUTE);
		expect(asked).toEqual(["sk-eur/stresne-boxy", "de-eur/stresne-boxy"]);
	});

	it("reads a shelf that keeps expiring every five minutes, and for a visitor whenever he comes", async () => {
		await fillShelves(SK, ["stresne-boxy"], quick);
		asked = [];
		stop = startShelfKeeper(quick);
		// Products written one by one, too slowly to count as a catalogue write.
		for (let minute = 0; minute < 60; minute++) {
			noteHomepageVisit(SK, ["stresne-boxy"]);
			expireShelf(SK, "stresne-boxy");
			await vi.advanceTimersByTimeAsync(MINUTE);
			// One saved product is often two expiries, and both are read at once.
			if (minute < 2) expect(asked).toHaveLength(minute + 1);
		}
		// And then one every five minutes, the one of the full hour included.
		expect(asked).toHaveLength(2 + 12);

		expireShelf(SK, "stresne-boxy");
		const reads = asked.length;
		expect(await shown(SK, "stresne-boxy")).toEqual([`${price}`]);
		expect(asked).toHaveLength(reads + 1);
	});

	it("tries a shelf again after the usual pause when the read after a change failed", async () => {
		await fillShelves(SK, ["stresne-boxy"], quick);
		const failing = vi.fn(async () => fault);
		stop = startShelfKeeper(failing);
		noteHomepageVisit(SK, ["stresne-boxy"]);
		expireShelf(SK, "stresne-boxy");
		await vi.advanceTimersByTimeAsync(3 * MINUTE);
		expect(failing).toHaveBeenCalledTimes(2);
	});

	it("waits for the end of a catalogue write, which would expire every shelf over and over", async () => {
		await fillShelves(SK, ["stresne-boxy"], quick);
		asked = [];
		stop = startShelfKeeper(quick);
		noteHomepageVisit(SK, ["stresne-boxy"]);
		for (let i = 0; i <= BATCH_EVENTS_PER_MINUTE; i++) noteRevalidateArrival();
		expireShelf(SK, "stresne-boxy");
		await vi.advanceTimersByTimeAsync(30_000);
		expect(asked).toEqual([]);
		await vi.advanceTimersByTimeAsync(MINUTE);
		expect(asked).toEqual(["sk-eur/stresne-boxy"]);
	});

	it("lets a shelf no homepage has shown for hours run out", async () => {
		await fillShelves(DE, ["stresne-boxy", "autochladnicky"], quick);
		stop = startShelfKeeper(quick);
		// The market sells no roof boxes: only the other shelf is ever shown.
		for (let hour = 0; hour < 12; hour++) {
			noteHomepageVisit(DE, ["autochladnicky"]);
			await vi.advanceTimersByTimeAsync(60 * MINUTE);
		}
		asked = [];
		await vi.advanceTimersByTimeAsync(2 * 60 * MINUTE);
		expect(new Set(asked)).toEqual(new Set(["de-eur/autochladnicky"]));
	});

	it("reads the shelves a slow homepage did not get to", async () => {
		stop = startShelfKeeper(quick);
		noteHomepageVisit(SK, ["stresne-boxy", "autochladnicky"]);
		await vi.advanceTimersByTimeAsync(MINUTE);
		expect(asked).toEqual(["sk-eur/stresne-boxy", "sk-eur/autochladnicky"]);
	});
});

describe("filling the shelves at boot", () => {
	it("skips what a visitor has already read and stops at the first failure", async () => {
		await readShelf(SK, "stresne-boxy", quick);
		expect(await fillShelves(SK, ["stresne-boxy", "autochladnicky"], quick)).toEqual(answered(1));
		expect(await fillShelves(DE, ["stresne-boxy", "autochladnicky"], async () => fault)).toEqual(fault);
		// The failure was nobody's: a visitor still asks for himself.
		expect(await shown(DE, "stresne-boxy")).toEqual(["3"]);
	});
});

describe("the category ids", () => {
	it("are read once an hour for all markets, again after a category event, and soon after a fault", async () => {
		const read = vi.fn(async () => answered({ "stresne-boxy": "id" }));
		await Promise.all([categoryIds(read), categoryIds(read)]);
		await vi.advanceTimersByTimeAsync(MAX_AGE_MS - 1);
		await categoryIds(read);
		expect(read).toHaveBeenCalledOnce();
		forgetCategoryIds();
		await categoryIds(read);
		expect(read).toHaveBeenCalledTimes(2);

		forgetCategoryIds();
		const failing = vi.fn(async () => fault);
		expect(await categoryIds(failing)).toEqual(fault);
		expect(await categoryIds(read)).toEqual(fault);
		await vi.advanceTimersByTimeAsync(2 * MINUTE);
		expect(await categoryIds(read)).toMatchObject({ ok: true });
	});
});
