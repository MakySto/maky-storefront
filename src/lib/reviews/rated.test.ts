import { beforeEach, describe, expect, it, vi } from "vitest";
import { type RatedProduct } from "./rated";
import { reviewEventTags } from "./tags";

const { executePublicGraphQL, reviewsState, readPublicRated } = vi.hoisted(() => ({
	executePublicGraphQL: vi.fn(),
	reviewsState: vi.fn(),
	readPublicRated: vi.fn(),
}));
vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock("./client", () => ({ readPublicRated }));
vi.mock("./settings", () => ({ reviewsState }));
vi.mock("./markets", () => ({
	reviewsMarket: (channel: string) => (channel === "sk" ? { code: "SK", copy: reviewsCopy("sk-SK") } : null),
}));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL }));
const { atLeast, matchRated, ratedOrder } = await import("./rated");
const { reviewsCopy } = await import("./copy");

const rated = (product: string, ...stars1to5: number[]): RatedProduct => ({
	product,
	stars1to5,
	variant: `v-${product}`,
});

describe("the order and the filter of a category by ratings", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		reviewsState.mockResolvedValue({ state: "on", capabilities: { sorting: true } });
	});

	it("E03 keeps a product of 3.96 out of 4 and more, although its card says 4,0", () => {
		const almost = rated("almost", 0, 0, 1, 24, 0);
		const exact = rated("exact", 0, 0, 1, 23, 1);
		expect(atLeast(4, [almost, exact])).toEqual([exact]);
	});

	const node = (id: string, ...variants: string[]) => ({
		node: { id, variants: variants.map((variant) => ({ id: variant })) },
	});
	const listing = (...edges: object[]) => ({
		ok: true,
		data: {
			category: {
				rated: { totalCount: edges.length, edges },
				all: { totalCount: 40 },
				main: { totalCount: 30 },
				accessories: { totalCount: 10 },
			},
		},
	});
	const category = { slug: "stresne-nosice", channel: "sk-eur" };

	it("E05 leaves a product with a choice unrated and stays inside the sets of the vehicle", async () => {
		executePublicGraphQL.mockResolvedValue(
			listing(node("b", "v-b"), node("a", "v-a"), node("choice", "v-choice", "v-other")),
		);
		const items = [
			rated("a", 0, 0, 0, 0, 9),
			rated("choice", 0, 0, 0, 0, 5),
			rated("b", 0, 0, 0, 5, 0),
			rated("elsewhere", 0, 0, 0, 0, 1),
		];
		const all = { ids: ["a", "b", "choice"] };
		const found = await matchRated(category, items, { all, main: undefined, accessories: undefined });
		expect(found).toEqual({ ranked: ["a", "b"], totals: { all: 40, main: 30, accessories: 10 } });
		expect(executePublicGraphQL).toHaveBeenCalledTimes(1);
		const { variables } = executePublicGraphQL.mock.calls[0]![1];
		expect(variables.ratedFilter).toEqual({ ids: ["a", "choice", "b"] });
		expect(variables.allFilter).toEqual(all);
	});

	const unfiltered = { all: undefined, main: undefined, accessories: undefined };

	it("asks Saleor for a hundred products at a time, and for none when nothing rated can be there", async () => {
		executePublicGraphQL.mockResolvedValue(listing());
		const many = Array.from({ length: 201 }, (_, index) => rated(`p${index}`, 0, 0, 0, 0, 1));
		await matchRated(category, many, unfiltered);
		expect(
			executePublicGraphQL.mock.calls.map(([, { variables }]) => variables.ratedFilter.ids.length),
		).toEqual([100, 100, 1]);
		executePublicGraphQL.mockClear();
		const none = await matchRated(category, many, { ...unfiltered, all: { ids: ["unrated"] } });
		expect(none!.ranked).toEqual([]);
		expect(executePublicGraphQL).not.toHaveBeenCalled();
	});

	it("counts the listing once and has at most four pages of 2 000 products on the way", async () => {
		let running = 0;
		let most = 0;
		executePublicGraphQL.mockImplementation(async () => {
			most = Math.max(most, ++running);
			await new Promise((resolve) => setTimeout(resolve, 2));
			running -= 1;
			return listing();
		});
		const many = Array.from({ length: 2_000 }, (_, index) => rated(`p${index}`, 0, 0, 0, 0, 1));
		expect((await matchRated(category, many, unfiltered))?.totals.all).toBe(40);
		const withTotals = executePublicGraphQL.mock.calls.map(([, { variables }]) => variables.withTotals);
		expect(withTotals).toHaveLength(20);
		expect(withTotals.filter(Boolean)).toHaveLength(1);
		expect(most).toBe(4);
	});

	it("gives up as a whole when Saleor is slow, and asks for nothing more", async () => {
		vi.useFakeTimers();
		try {
			executePublicGraphQL.mockImplementation(
				() => new Promise((resolve) => setTimeout(() => resolve(listing()), 1_000)),
			);
			const many = Array.from({ length: 2_000 }, (_, index) => rated(`p${index}`, 0, 0, 0, 0, 1));
			const found = matchRated(category, many, unfiltered);
			await vi.advanceTimersByTimeAsync(2_500);
			expect(await found).toBeNull();
			await vi.advanceTimersByTimeAsync(20_000);
			expect(executePublicGraphQL).toHaveBeenCalledTimes(12);
		} finally {
			vi.useRealTimers();
		}
	});

	it("offers no order rather than half of one", async () => {
		const items = Array.from({ length: 101 }, (_, index) => rated(`p${index}`, 0, 0, 0, 0, 1));
		executePublicGraphQL
			.mockResolvedValueOnce(listing(node("p0", "v-p0")))
			.mockResolvedValueOnce({ ok: false, error: { message: "down" } });
		expect(await matchRated(category, items, unfiltered)).toBeNull();
	});

	const page = (items: readonly RatedProduct[], over: object = {}) => ({
		status: "ok",
		value: { items, next: null, revision: "a", state: "complete", total: items.length, ...over },
	});
	const conflict = { status: "rejected", code: "VERSION_CONFLICT" };

	it("puts together every page of one order", async () => {
		const [a, b, c] = ["a", "b", "c"].map((name) => rated(name, 0, 0, 0, 0, 1));
		readPublicRated
			.mockResolvedValueOnce(page([a!, b!], { next: "a.2", total: 3 }))
			.mockResolvedValueOnce(page([c!], { total: 3 }));
		expect((await ratedOrder("sk"))?.items).toEqual([a, b, c]);
		expect(readPublicRated.mock.calls).toEqual([
			["SK", null],
			["SK", "a.2"],
		]);
	});

	it.each([
		["the cursor is of an older order", conflict],
		[
			"the next page is of another order",
			{ ...page([rated("x", 1, 0, 0, 0, 0)], { revision: "b", total: 2 }) },
		],
	])("starts once more from the first page when %s", async (_name, second) => {
		const [a, b] = ["a", "b"].map((name) => rated(name, 0, 0, 0, 0, 1));
		const first = page([a!], { next: "a.1", total: 2 });
		readPublicRated
			.mockResolvedValueOnce(first)
			.mockResolvedValueOnce(second)
			.mockResolvedValueOnce(page([b!, a!], { revision: "b" }));
		expect((await ratedOrder("sk"))?.items).toEqual([b, a]);
		// And not for ever: an order that keeps changing is no order this time.
		readPublicRated.mockReset();
		readPublicRated.mockImplementation(async (_market, cursor) => (cursor ? second : first));
		expect((await ratedOrder("sk"))?.items).toBeNull();
		expect(readPublicRated).toHaveBeenCalledTimes(4);
	});

	it("is not offered from a part of the pages", async () => {
		readPublicRated
			.mockResolvedValueOnce(page([rated("a", 0, 0, 0, 0, 1)], { next: "a.1", total: 2 }))
			.mockResolvedValueOnce({ status: "unavailable" });
		expect((await ratedOrder("sk"))?.items).toBeNull();
		expect(readPublicRated).toHaveBeenCalledTimes(2);
	});

	it("is offered with its texts only where it is switched on and something is rated", async () => {
		const items = [rated("a", 0, 0, 0, 0, 1)];
		readPublicRated.mockResolvedValue(page(items));
		expect(await ratedOrder("sk")).toEqual({ copy: reviewsCopy("sk-SK")!.listing, items });

		readPublicRated.mockResolvedValue(page([]));
		expect((await ratedOrder("sk"))?.items).toEqual([]);
		// Switched off in the CMS: nothing hints at it. More of them than it can order: the listing can say so.
		readPublicRated.mockResolvedValue(page([], { state: "off" }));
		expect(await ratedOrder("sk")).toBeNull();
		readPublicRated.mockResolvedValue(page([], { state: "too-many", total: 2_001 }));
		expect((await ratedOrder("sk"))?.items).toBeNull();
		readPublicRated.mockResolvedValue({ status: "unavailable" });
		expect((await ratedOrder("sk"))?.items).toBeNull();

		readPublicRated.mockClear();
		expect(await ratedOrder("de")).toBeNull();
		for (const state of [{ state: "off" }, { state: "on", capabilities: { sorting: false } }]) {
			reviewsState.mockResolvedValue(state);
			expect(await ratedOrder("sk")).toBeNull();
		}
		reviewsState.mockResolvedValue({ state: "unavailable" });
		expect((await ratedOrder("sk"))?.items).toBeNull();
		expect(readPublicRated).not.toHaveBeenCalled();
	});

	it("does not hold the listing up when the CMS is slow", async () => {
		readPublicRated.mockReturnValue(new Promise(() => {}));
		const start = performance.now();
		expect((await ratedOrder("sk"))?.items).toBeNull();
		expect(performance.now() - start).toBeLessThan(2_500);
	});

	it("is read again after any vote in the market, not after a question", () => {
		const subject = "variant:VmFyOjE=";
		const order = "cms:reviews:SK:rated";
		expect(reviewEventTags({ market: "SK", subjects: [subject], questions: [] })).toContain(order);
		expect(reviewEventTags({ market: "SK", subjects: [], questions: [subject] })).not.toContain(order);
	});
});
