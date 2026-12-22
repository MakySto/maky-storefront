import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	CategoryFacetsDocument,
	CategoryNavigationDocument,
	CategoryPricesDocument,
	ListingProductTypesDocument,
	SearchShelfProductsDocument,
} from "@/gql/graphql";
import { __bootWarmupsSettled, startBootWarmups } from "./boot-warmups";
import { __forgetAllKept } from "./cache/kept-read";
import { CHANNEL_MAP } from "./channel-map";
import { getCategoryFacets } from "./listing/category-facets";
import { getCategoryPriceBands } from "./listing/category-prices";
import { peekShelfIndex, readShelfIndex } from "./search/shelf-source";
import { resetSitemapSnapshotsForTests } from "./seo/sitemap-snapshot";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ graphql: vi.fn(), brands: vi.fn(), sitemap: vi.fn(), home: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL: mocks.graphql }));
vi.mock("./brands/catalog", () => ({ createBrandWarmup: () => mocks.brands }));
vi.mock("./seo/product-walk", () => ({ prewarmProductWalks: mocks.sitemap }));
// Its own tests: lib/homepage/featured.test.ts.
vi.mock("./homepage/featured", () => ({ prewarmFeaturedShelves: mocks.home }));

const all = { brands: true, sitemap: true, categories: true, search: true, home: true };
const sk = "sk-eur";
const bikes = "nosice-bicyklov";
const types = {
	pageInfo: { hasNextPage: false },
	edges: [
		{ node: { id: "1", slug: "roof-rack-bundle" } },
		{ node: { id: "2", slug: "carrier" } },
		{ node: { id: "3", slug: "automotive-accessory-spare-part" } },
	],
};

const calls = (document: unknown) => mocks.graphql.mock.calls.filter(([doc]) => doc === document);

beforeEach(() => {
	vi.stubEnv("MAKY_LIVE_MARKETS", "de,sk");
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	mocks.graphql.mockImplementation(async (doc) => {
		if (doc === ListingProductTypesDocument) return { ok: true, data: { productTypes: types } };
		const pageInfo = { hasNextPage: false, endCursor: null };
		if (doc === SearchShelfProductsDocument) return { ok: true, data: { products: { pageInfo, edges: [] } } };
		const edges = ["A", "B"].map((name) => ({
			node: {
				brand: { values: [{ slug: name, name }] },
				pricing: { priceRange: { start: { gross: { currency: "EUR", amount: 20 } } } },
			},
		}));
		return {
			ok: true,
			data: {
				category: {
					id: "c",
					slug: "stresne-nosice",
					name: "Nosiče",
					translation: null,
					products: { pageInfo, totalCount: 2, edges },
				},
			},
		};
	});
});

afterEach(async () => {
	await __bootWarmupsSettled();
	__forgetAllKept();
	resetSitemapSnapshotsForTests();
	vi.resetAllMocks();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

describe("catalogue warm-up", () => {
	it("starts local search and brands before the other markets, with one complete type list and the same bike filters as a request", async () => {
		let finish!: () => void;
		mocks.brands.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		startBootWarmups(all);
		await vi.waitFor(() => expect(mocks.brands).toHaveBeenCalledOnce(), { timeout: 3500 });
		try {
			expect(mocks.sitemap).not.toHaveBeenCalled();
			const search = calls(SearchShelfProductsDocument);
			expect(search).toHaveLength(1);
			expect(search[0]![1].variables).toMatchObject({ channel: sk, productTypes: ["2", "3"] });
			const navigation = calls(CategoryNavigationDocument);
			expect(navigation.map(([, options]) => options.variables.channel)).toEqual([sk]);
			expect(mocks.brands).toHaveBeenCalledWith(["sk"]);
			expect(navigation[0]![1].variables.accessoryTypes).toEqual(["3"]);
			const order = mocks.graphql.mock.calls;
			expect(order.indexOf(navigation[0]!)).toBeLessThan(order.indexOf(search[0]!));
			expect(calls(CategoryFacetsDocument)).toHaveLength(1);
			expect(
				calls(CategoryPricesDocument).filter(([, options]) => options.variables.slug === bikes),
			).toHaveLength(1);
			const requests = order.length;
			expect((await getCategoryFacets(bikes, sk))?.brands).toHaveLength(2);
			expect((await getCategoryPriceBands(bikes, sk))?.currency).toBe("EUR");
			expect(await readShelfIndex(sk)).toBe(peekShelfIndex(sk));
			expect(mocks.graphql).toHaveBeenCalledTimes(requests);
		} finally {
			finish();
		}
		await __bootWarmupsSettled();
		// And twice for the markets that could not be counted in their turn.
		expect(mocks.brands.mock.calls).toEqual([[["sk"]], [["de"]], [[]], [[]]]);
		const order = mocks.brands.mock.invocationCallOrder;
		const walk = mocks.sitemap.mock.invocationCallOrder[0]!;
		expect(order[2]).toBeLessThan(walk);
		expect(order[3]).toBeGreaterThan(walk);
		expect(calls(CategoryNavigationDocument).map(([, options]) => options.variables.channel)).toEqual([
			sk,
			"de-eur",
		]);
		expect(calls(ListingProductTypesDocument)).toHaveLength(1);
		expect(calls(SearchShelfProductsDocument).map(([, options]) => options.variables.channel)).toEqual([
			sk,
			"de-eur",
		]);
		expect(mocks.sitemap).toHaveBeenCalledOnce();
	});

	it("joins a cold search in flight, then builds each live market exactly once with one type request", async () => {
		const markets = Object.keys(CHANNEL_MAP);
		vi.stubEnv("MAKY_LIVE_MARKETS", markets.join(","));
		let finish!: () => void;
		mocks.graphql.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = () => resolve({ ok: true, data: { productTypes: types } });
				}),
		);
		startBootWarmups({ ...all, categories: false });
		await vi.waitFor(() => expect(mocks.graphql).toHaveBeenCalledOnce());
		try {
			// A visit may use Saleor while the index is cold. It must not duplicate
			// the build or cancel the work that will finish for the next visit.
			expect(await readShelfIndex(sk, { waitMs: 0 })).toBeNull();
			expect(calls(ListingProductTypesDocument)).toHaveLength(1);
		} finally {
			finish();
		}
		await __bootWarmupsSettled();
		expect(await readShelfIndex(sk)).not.toBeNull();
		expect(calls(ListingProductTypesDocument)).toHaveLength(1);
		expect(calls(SearchShelfProductsDocument).map(([, options]) => options.variables.channel)).toEqual(
			markets.map((market) => CHANNEL_MAP[market]!.saleorSlug),
		);
	});

	it("does not keep a partial type list or share a boot read with later on-demand rebuilds", async () => {
		mocks.graphql.mockResolvedValueOnce({
			ok: true,
			data: { productTypes: { ...types, pageInfo: { hasNextPage: true } } },
		});
		startBootWarmups({ ...all, categories: false });
		await __bootWarmupsSettled();
		expect(calls(ListingProductTypesDocument)).toHaveLength(2);
		expect(peekShelfIndex(sk)).toBeUndefined();
		expect(peekShelfIndex("de-eur")).toBeDefined();
		expect(await readShelfIndex(sk)).not.toBeNull();
		expect(calls(ListingProductTypesDocument)).toHaveLength(3);
	});

	it("does not warm a preview channel and keeps the remaining warm-ups independent", async () => {
		vi.stubEnv("MAKY_LIVE_MARKETS", "de");
		startBootWarmups({ ...all, search: false, brands: false });
		await __bootWarmupsSettled();
		expect(calls(CategoryNavigationDocument)).toHaveLength(1);
		expect(calls(CategoryNavigationDocument)[0]![1].variables.channel).toBe("de-eur");
		expect(calls(CategoryFacetsDocument)).toHaveLength(0);
		expect(calls(SearchShelfProductsDocument)).toHaveLength(0);
		expect(mocks.brands).not.toHaveBeenCalled();
		expect(mocks.sitemap).toHaveBeenCalledOnce();
	});

	it("reads the first market's homepage before anything else, and the others' before their categories", async () => {
		const asked: number[] = [];
		mocks.home.mockImplementation(async () => void asked.push(calls(CategoryNavigationDocument).length));
		startBootWarmups(all);
		await __bootWarmupsSettled();
		expect(mocks.home.mock.calls).toEqual([[["sk"]], [["de"]]]);
		expect(asked).toEqual([0, 1]);
	});

	it("goes on with the rest when the homepage's products cannot be read", async () => {
		mocks.home.mockRejectedValue(new Error("sk-eur: timeout"));
		startBootWarmups(all);
		await __bootWarmupsSettled();
		expect(mocks.brands.mock.calls.slice(0, 2)).toEqual([[["sk"]], [["de"]]]);
		expect(mocks.sitemap).toHaveBeenCalledOnce();
	});

	it("does no data work when disabled", async () => {
		startBootWarmups({ brands: false, sitemap: false, categories: false, search: false });
		await __bootWarmupsSettled();
		expect(mocks.graphql).not.toHaveBeenCalled();
		expect(mocks.brands).not.toHaveBeenCalled();
		expect(mocks.sitemap).not.toHaveBeenCalled();
		expect(mocks.home).not.toHaveBeenCalled();
	});
});
