import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The listing's side reads on a Saleor that stalls (2026-11-15: a trivial `{ shop { name } }` took 2.3 s, 7.7 s
 * and 1 s among answers of 40 to 70 ms): the price bands, the maker filter and the row of sub-categories keep
 * their last answer, serve it at once when Saleor is slow, and a big category skips the read that only
 * counted its products.
 */

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({ cacheLife: vi.fn(), executePublicGraphQL: vi.fn() }));
vi.mock("next/cache", () => ({ cacheLife: mocks.cacheLife, cacheTag: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL: mocks.executePublicGraphQL }));

import {
	__forgetCategoryPriceBands,
	getCategoryPriceBands,
	prewarmCategoryPriceBands,
} from "@/lib/listing/category-prices";
import { __forgetCategoryFacets, getCategoryFacets } from "@/lib/listing/category-facets";

const SK = "sk-eur";
const money = (amount: number) => ({ amount, currency: "EUR" });
const products = (amount: number, totalCount: number) => ({
	ok: true,
	data: {
		category: {
			products: {
				totalCount,
				pageInfo: { hasNextPage: false, endCursor: null },
				edges: [{ node: { pricing: { priceRange: { start: { gross: money(amount) } } } } }],
			},
		},
	},
});

beforeEach(() => {
	vi.clearAllMocks();
	vi.useRealTimers();
	__forgetCategoryPriceBands();
	__forgetCategoryFacets();
	vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("price bands", () => {
	it("a category known to be big reads its two ends and nothing else", async () => {
		mocks.executePublicGraphQL.mockImplementation(async (_doc, { variables }) =>
			products(variables.sortBy.direction === "ASC" ? 12 : 480, 26_278),
		);
		const bands = await getCategoryPriceBands("stresne-nosice", SK, true);
		expect(bands?.currency).toBe("EUR");
		expect(bands?.boundaries.length).toBeGreaterThan(0);
		// Two queries, both for one product: not a page of a hundred first.
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(2);
		for (const [, options] of mocks.executePublicGraphQL.mock.calls) {
			expect(options.variables.first).toBe(1);
			expect(options.variables.sortBy.field).toBe("PRICE");
			// Saleor counts the whole category for a selected `totalCount`; nothing here reads it.
			expect(options.variables.withTotal).toBe(false);
		}
	});

	it("a category not known to be big still counts first, as before", async () => {
		mocks.executePublicGraphQL.mockResolvedValue(products(30, 5));
		await getCategoryPriceBands("nosice-lyzi", SK);
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(1);
		expect(mocks.executePublicGraphQL.mock.calls[0]![1].variables.first).toBe(100);
		// The first page decides from the count, so it asks for it.
		expect(mocks.executePublicGraphQL.mock.calls[0]![1].variables.withTotal).not.toBe(false);
	});

	it("the later pages of a small category do not ask for the count again", async () => {
		const page = (hasNextPage: boolean, totalCount: number) => ({
			ok: true,
			data: {
				category: {
					products: {
						totalCount,
						pageInfo: { hasNextPage, endCursor: hasNextPage ? "c1" : null },
						edges: [{ node: { pricing: { priceRange: { start: { gross: money(20) } } } } }],
					},
				},
			},
		});
		mocks.executePublicGraphQL.mockResolvedValueOnce(page(true, 150)).mockResolvedValueOnce(page(false, 150));
		await getCategoryPriceBands("autochladnicky", SK);
		const [first, second] = mocks.executePublicGraphQL.mock.calls.map(([, options]) => options.variables);
		expect(first.withTotal).not.toBe(false);
		expect(second.withTotal).toBe(false);
	});

	it("a Saleor that answers late is not asked again by the next visit, and the late answer is kept", async () => {
		let release: (() => void) | undefined;
		mocks.executePublicGraphQL.mockImplementation(
			(_doc, { variables }) =>
				new Promise((resolve) => {
					release = () => resolve(products(variables.sortBy.direction === "ASC" ? 12 : 480, 26_278));
					setTimeout(release, 30);
				}),
		);
		// The 2 s a visit waits are shortened by the test through a slow source that lands after 30 ms.
		const first = await getCategoryPriceBands("stresne-nosice", SK, true);
		expect(first?.boundaries.length).toBeGreaterThan(0);
		mocks.executePublicGraphQL.mockClear();
		// Within the minute the answer is the kept one: Saleor is not asked at all.
		const again = await getCategoryPriceBands("stresne-nosice", SK, true);
		expect(again).toEqual(first);
		expect(mocks.executePublicGraphQL).not.toHaveBeenCalled();
	});

	it("the boot warm-up leaves the answer kept for the first visitor", async () => {
		mocks.executePublicGraphQL.mockImplementation(async (_doc, { variables }) =>
			products(variables.sortBy.direction === "ASC" ? 12 : 480, 26_278),
		);
		await expect(prewarmCategoryPriceBands("stresne-nosice", SK, true)).resolves.toBe(true);
		mocks.executePublicGraphQL.mockClear();
		await getCategoryPriceBands("stresne-nosice", SK, true);
		expect(mocks.executePublicGraphQL).not.toHaveBeenCalled();
	});
});

describe("maker and volume filters", () => {
	const product = (id: string, slug: string) => ({ id, slug, productType: { slug: "bike-carrier" } });
	const page = (node: ReturnType<typeof product>, cursor: string | null) => ({
		ok: true,
		data: {
			category: {
				products: {
					totalCount: 2,
					pageInfo: { hasNextPage: cursor !== null, endCursor: cursor },
					edges: [{ node }],
				},
			},
		},
	});
	it("partitions using every facet page, without extra role queries", async () => {
		mocks.executePublicGraphQL
			.mockResolvedValueOnce(page(product("main", "nosic"), "next"))
			.mockResolvedValueOnce(
				page(product("part", "adapter-pre-nosice-bicykla-pureinstinct-na-stvorhranne-tyce-pz-859"), null),
			);
		const result = await getCategoryFacets("nosice-bicyklov", SK);
		expect(result?.productGroups).toEqual({ main: ["main"], accessories: ["part"] });
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(2);
	});
	const ends = (count = 101) => {
		const first = page(product("1", "one"), "first-page");
		first.data.category.products.totalCount = count;
		first.data.category.products.edges = Array.from({ length: 100 }, (_, i) => ({
			node: product(String(i + 1), "product-" + i),
		}));
		return first;
	};
	it("starts both ends together for a known two-page shelf and keeps the last product", async () => {
		let finish!: (value: ReturnType<typeof page>) => void;
		const pending = new Promise<ReturnType<typeof page>>((resolve) => {
			finish = resolve;
		});
		mocks.executePublicGraphQL
			.mockReturnValueOnce(pending)
			.mockResolvedValueOnce(
				page(product("part", "adapter-pre-nosice-bicykla-pureinstinct-na-stvorhranne-tyce-pz-859"), null),
			);
		const reading = getCategoryFacets("nosice-bicyklov", SK, 101);
		await vi.waitFor(() => expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(2));
		expect(mocks.executePublicGraphQL.mock.calls[1]?.[1].variables).toMatchObject({
			first: undefined,
			last: 1,
			withTotal: false,
		});
		finish(ends());
		const result = await reading;
		expect(result?.productGroups?.main).toHaveLength(100);
		expect(result?.productGroups?.accessories).toEqual(["part"]);
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(2);
	});
	// The hint comes from a page that can be older than the shelf. A product added or removed since
	// must not cost the shelf its filters: the two ends are dropped and the shelf is read forward.
	const part = product("part", "adapter-pre-nosice-bicykla-pureinstinct-na-stvorhranne-tyce-pz-859");
	const rest = (...nodes: Array<ReturnType<typeof product>>) => {
		const last = page(nodes[0]!, null);
		last.data.category.products.edges = nodes.map((node) => ({ node }));
		return last;
	};
	it.each([
		// One product more than the page knew.
		[102, "new", [product("101", "product-100"), part]],
		// One came and one went: the count is the same and the ends overlap.
		[101, "1", [part]],
	] as const)(
		"reads the shelf forward when the two ends are not the shelf (%s, %s)",
		async (count, id, remaining) => {
			mocks.executePublicGraphQL
				.mockResolvedValueOnce(ends(count))
				.mockResolvedValueOnce(page(product(id, "tail"), null))
				.mockResolvedValueOnce(rest(...remaining));
			const result = await getCategoryFacets("nosice-bicyklov", SK, 101);
			expect(result?.productGroups?.main).toHaveLength(count - 1);
			expect(result?.productGroups?.accessories).toEqual(["part"]);
			// The third request continues from the first page's cursor and does not count the shelf again.
			expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(3);
			expect(mocks.executePublicGraphQL.mock.calls[2]?.[1].variables).toMatchObject({
				first: 100,
				last: undefined,
				after: "first-page",
				withTotal: false,
			});
		},
	);
	it("reads the shelf forward when the end of it does not answer", async () => {
		mocks.executePublicGraphQL
			.mockResolvedValueOnce(ends(101))
			.mockResolvedValueOnce({ ok: true, data: { category: null } })
			.mockResolvedValueOnce(rest(part));
		const result = await getCategoryFacets("nosice-bicyklov", SK, 101);
		expect(result?.productGroups?.main).toHaveLength(100);
		expect(result?.productGroups?.accessories).toEqual(["part"]);
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(3);
	});
	it("still has no answer when the forward read cannot be completed either", async () => {
		mocks.executePublicGraphQL
			.mockResolvedValueOnce(ends(102))
			.mockResolvedValueOnce(page(product("new", "tail"), null))
			.mockResolvedValueOnce({ ok: true, data: { category: null } });
		await expect(getCategoryFacets("nosice-bicyklov", SK, 101)).resolves.toBeNull();
	});
	it("abandons incomplete pagination on a repeated cursor", async () => {
		mocks.executePublicGraphQL.mockResolvedValue(page(product("main", "nosic"), "next"));
		await expect(getCategoryFacets("nosice-bicyklov", SK)).resolves.toBeNull();
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(2);
	});
	it("never passes a partial set of ids when the next facet page disappears", async () => {
		mocks.executePublicGraphQL
			.mockResolvedValueOnce(page(product("main", "nosic"), "next"))
			.mockResolvedValueOnce({ ok: true, data: { category: null } });
		await expect(getCategoryFacets("nosice-bicyklov", SK)).resolves.toBeNull();
	});

	it("a category known to be big asks Saleor nothing: it has no facets", async () => {
		await expect(getCategoryFacets("stresne-nosice", SK, 25_000)).resolves.toBeNull();
		expect(mocks.executePublicGraphQL).not.toHaveBeenCalled();
	});
});
