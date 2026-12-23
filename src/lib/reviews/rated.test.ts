import { beforeEach, describe, expect, it, vi } from "vitest";
import { type RatedProduct } from "./rated";
import { reviewEventTags } from "./tags";

const { executePublicGraphQL, marketWith, readPublicRated } = vi.hoisted(() => ({
	executePublicGraphQL: vi.fn(),
	marketWith: vi.fn(),
	readPublicRated: vi.fn(),
}));
vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock("./client", () => ({ readPublicRated }));
vi.mock("./settings", () => ({ marketWith }));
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
		marketWith.mockResolvedValue({ code: "SK", copy: reviewsCopy("sk-SK") });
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

	it("offers no order rather than half of one", async () => {
		const items = Array.from({ length: 101 }, (_, index) => rated(`p${index}`, 0, 0, 0, 0, 1));
		executePublicGraphQL
			.mockResolvedValueOnce(listing(node("p0", "v-p0")))
			.mockResolvedValueOnce({ ok: false, error: { message: "down" } });
		expect(await matchRated(category, items, unfiltered)).toBeNull();
	});

	it("is offered with its texts only where it is switched on and something is rated", async () => {
		const items = [rated("a", 0, 0, 0, 0, 1)];
		const answer = (value: object) => ({ status: "ok", value: { enabled: true, items, ...value } });
		readPublicRated.mockResolvedValue(answer({}));
		expect(await ratedOrder("sk")).toEqual({ copy: reviewsCopy("sk-SK")!.listing, items });

		readPublicRated.mockResolvedValue(answer({ enabled: false, items: [] }));
		expect(await ratedOrder("sk")).toBeNull();
		readPublicRated.mockResolvedValue(answer({ items: [] }));
		expect(await ratedOrder("sk")).toBeNull();
		readPublicRated.mockResolvedValue({ status: "unavailable" });
		expect(await ratedOrder("sk")).toBeNull();

		readPublicRated.mockClear();
		marketWith.mockResolvedValue(null);
		expect(await ratedOrder("sk")).toBeNull();
		expect(readPublicRated).not.toHaveBeenCalled();
	});

	it("does not hold the listing up when the CMS is slow", async () => {
		readPublicRated.mockReturnValue(new Promise(() => {}));
		const start = performance.now();
		expect(await ratedOrder("sk")).toBeNull();
		expect(performance.now() - start).toBeLessThan(2_500);
	});

	it("is read again after any vote in the market, not after a question", () => {
		const subject = "variant:VmFyOjE=";
		const order = "cms:reviews:SK:rated";
		expect(reviewEventTags({ market: "SK", subjects: [subject], questions: [] })).toContain(order);
		expect(reviewEventTags({ market: "SK", subjects: [], questions: [subject] })).not.toContain(order);
	});
});
