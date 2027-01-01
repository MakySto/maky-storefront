import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { executePublicGraphQL, loadCatalogView, stockedBrandSlugs, getShelfCodes } = vi.hoisted(() => ({
	executePublicGraphQL: vi.fn(),
	loadCatalogView: vi.fn(),
	stockedBrandSlugs: vi.fn(),
	getShelfCodes: vi.fn(),
}));

vi.mock("@/lib/graphql", () => ({ executePublicGraphQL }));
/** The makers a channel sells are `lib/brands/catalog.ts`' business and have a test of their own. */
vi.mock("@/lib/brands/catalog", () => ({ stockedBrandSlugs }));
/** Which codes the snow-chain shelf sells is `lib/listing/shelf-codes.ts`' business; the sizes are the sealed list's own. */
vi.mock("@/lib/listing/shelf-codes", () => ({ getShelfCodes }));
/**
 * Only the LOADER is mocked. `catalogServesMarket` stays real, because the
 * language gate is one of the things under test here and a hand-written copy of it
 * in this file could agree with a stale version of the rule it mirrors.
 */
vi.mock("@/lib/catalog-content/resolve", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/catalog-content/resolve")>()),
	loadCatalogView,
}));

import {
	SitemapCategoriesDocument,
	SitemapProductsDocument,
	SitemapProductCountDocument,
} from "@/gql/graphql";
import { resolveSitemap } from "next/dist/build/webpack/loaders/metadata/resolve-route-data";
import sitemap, {
	MAX_URLS_PER_SITEMAP,
	planShards,
	renderSitemapIndex,
	renderUrlset,
	sitemapShardEntries,
	sitemapShards,
} from "./sitemap";
import { REVERSE_MAP } from "@/lib/channel-map";
import { resetLiveCategoriesForTests } from "@/lib/live-categories";
import { prewarmProductWalks } from "./product-walk";
import {
	MIN_REFRESH_AFTER_EVENT_MS,
	markSitemapStale,
	resetSitemapSnapshotsForTests,
} from "./sitemap-snapshot";
import { installFakeSaleor } from "@/lib/live-categories.testkit";

/**
 * The sitemap must enumerate the WHOLE catalogue or fail.
 *
 * It used to stop after twenty pages. That was a backstop sized against 458
 * products, and it aged into a truncation the moment CFM rendered 9 192 Slovak
 * descriptions: 9 192 at 100 a page is 92 pages, so every build would have
 * thrown at product 2 000 — or, before the throw was added, quietly published a
 * sitemap missing 78% of the shop, which Google reads as "those URLs are gone".
 *
 * So the two properties under test are the two halves of the same promise:
 * paginate to the end of the connection, and turn a connection that cannot end
 * into a loud error rather than an infinite loop or a short list.
 *
 * Saleor is mocked, deliberately and entirely. A 92-page walk against a live API
 * would be a slow, flaky test of somebody else's uptime; what is being asserted
 * here is this file's loop, and the loop only needs a connection that behaves
 * like a connection.
 */

const BASE = "https://maky.store";
const CATALOGUE_SIZE = 9_192;
const PAGE_SIZE = 100;
const EXPECTED_PAGES = Math.ceil(CATALOGUE_SIZE / PAGE_SIZE); // 92

/** Product entries are the ones this file gives priority 0.6 — see marketEntries. */
const PRODUCT_PRIORITY = 0.6;

type Variables = { channel: string; first: number; after?: string | null };

/**
 * Cursors here are `offset:<n>` so the fixture can answer any `after` without
 * keeping walk state. Saleor's are opaque base64, but the only property the loop
 * relies on is that a cursor identifies a position, which this preserves.
 */
function offsetOf(after: string | null | undefined): number {
	return after ? Number(after.slice("offset:".length)) : 0;
}

function productPage(after: string | null | undefined, size = CATALOGUE_SIZE) {
	const start = offsetOf(after);
	const end = Math.min(start + PAGE_SIZE, size);

	return {
		ok: true as const,
		data: {
			products: {
				edges: Array.from({ length: end - start }, (_, i) => ({
					node: { slug: `produkt-${start + i + 1}`, updatedAt: "2026-09-01T08:00:00+00:00" },
				})),
				pageInfo: { hasNextPage: end < size, endCursor: `offset:${end}` },
			},
		},
	};
}

/** One stocked category and one empty one — the empty one must not be listed. */
const categoriesResult = {
	ok: true as const,
	data: {
		categories: {
			edges: [
				{ node: { slug: "nosice-bicyklov", products: { edges: [{ node: { id: "p1" } }] } } },
				{ node: { slug: "prazdna-kategoria", products: { edges: [] } } },
			],
			pageInfo: { hasNextPage: false, endCursor: "offset:2" },
		},
	},
};

/**
 * Serve products from `pages`, categories from the fixture above.
 *
 * `count` answers `SitemapProductCount`, which the INDEX uses instead of walking the
 * catalogue. It defaults to walking `pages` once and counting what comes back, so a test that
 * only describes its catalogue keeps getting a truthful count for free.
 */
function serve(
	pages: (after: string | null | undefined) => unknown,
	categories: (after: string | null | undefined) => unknown = () => categoriesResult,
	count?: number,
) {
	executePublicGraphQL.mockImplementation((document: unknown, options: { variables: Variables }) => {
		if (document === SitemapProductsDocument) return Promise.resolve(pages(options.variables.after));
		if (document === SitemapCategoriesDocument) return Promise.resolve(categories(options.variables.after));
		if (document === SitemapProductCountDocument) {
			const total = count ?? countFrom(pages);
			return Promise.resolve({ ok: true, data: { products: { totalCount: total } } });
		}
		throw new Error("the sitemap asked for a document this test does not serve");
	});
}

/** How many products `pages` yields, by reading it the way `collectConnection` does. */
function countFrom(pages: (after: string | null | undefined) => unknown): number {
	let after: string | null | undefined = undefined;
	let total = 0;
	for (let guard = 0; guard < 1000; guard++) {
		const page = pages(after) as
			| {
					ok?: boolean;
					data?: {
						products?: { edges?: unknown[]; pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } };
					};
			  }
			| undefined;
		const products = page?.data?.products;
		if (!page?.ok || !products) return total;
		total += products.edges?.length ?? 0;
		if (!products.pageInfo?.hasNextPage) return total;
		after = products.pageInfo.endCursor;
	}
	return total;
}

/** How many times the INDEX asked Saleor to count, rather than to walk. */
function productCountCalls(): number {
	return executePublicGraphQL.mock.calls.filter((call) => call[0] === SitemapProductCountDocument).length;
}

function productUrls(entries: Awaited<ReturnType<typeof sitemap>>): string[] {
	return entries.filter((entry) => entry.priority === PRODUCT_PRIORITY).map((entry) => entry.url);
}

function productPageCalls(): number {
	return executePublicGraphQL.mock.calls.filter((call) => call[0] === SitemapProductsDocument).length;
}

beforeEach(() => {
	// The product lists are kept in the process by design; a test starts with none.
	resetSitemapSnapshotsForTests();
	process.env.NEXT_PUBLIC_STOREFRONT_URL = BASE;
	// `sk` is the default live market; an inherited override would change the
	// number of markets walked and with it every count below.
	delete process.env.MAKY_LIVE_MARKETS;
	delete process.env.MAKY_INDEXABLE_MARKETS;
	executePublicGraphQL.mockReset();
	// Default: no catalogue snapshot, which is what a deployment without
	// MAKY_CATALOG_CONTENT_PATH serves. The vehicle-page tests opt in.
	loadCatalogView.mockReset();
	loadCatalogView.mockResolvedValue({ ready: false, reason: "no snapshot", status: catalogStatus(null) });
	// No maker unless a test names some: the pages shard of most tests is the one it was before the brand pages.
	stockedBrandSlugs.mockReset();
	stockedBrandSlugs.mockResolvedValue(new Set<string>());
	// The snow-chain shelf sells nothing unless a test stocks it.
	getShelfCodes.mockReset();
	getShelfCodes.mockResolvedValue([]);
	// The sitemap asks the live category list to be current. With no Saleor endpoint that is a no-op,
	// so no test here reaches for a real one because the shell it runs in happens to have one set;
	// the tests of categories created in Saleor install a fake.
	vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", "");
});

afterEach(() => {
	delete process.env.NEXT_PUBLIC_STOREFRONT_URL;
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	resetLiveCategoriesForTests();
	resetSitemapSnapshotsForTests();
});

describe("the whole catalogue, or an error", () => {
	it("emits all 9 192 product URLs with nothing truncated", async () => {
		serve((after) => productPage(after));

		const urls = productUrls(await sitemap());

		expect(urls).toHaveLength(CATALOGUE_SIZE);
		expect(new Set(urls).size, "no slug listed twice").toBe(CATALOGUE_SIZE);
		expect(urls[0]).toBe(`${BASE}/sk/produkt-1`);
		expect(urls.at(-1)).toBe(`${BASE}/sk/produkt-${CATALOGUE_SIZE}`);
		expect(productPageCalls(), "walked the connection to its end").toBe(EXPECTED_PAGES);
	});

	it("keeps going past the twenty-page ceiling that used to cap it", async () => {
		serve((after) => productPage(after));

		const urls = new Set(productUrls(await sitemap()));

		// Page 21 and beyond: the first product the old MAX_PAGES = 20 could never
		// have reached, and the last one in the catalogue.
		expect(urls.has(`${BASE}/sk/produkt-2001`)).toBe(true);
		expect(urls.has(`${BASE}/sk/produkt-9192`)).toBe(true);
	});

	it("still lists the market, its stocked categories and the Slovak legal pages", async () => {
		serve((after) => productPage(after));

		const urls = (await sitemap()).map((entry) => entry.url);

		expect(urls).toContain(`${BASE}/sk`);
		expect(urls).toContain(`${BASE}/sk/products`);
		// Every category Saleor holds is root-level; one nobody has learned yet keeps /categories/.
		expect(urls).toContain(`${BASE}/sk/nosice-bicyklov`);
		expect(urls, "an empty category is thin content, not a canonical URL").not.toContain(
			`${BASE}/sk/prazdna-kategoria`,
		);
		expect(urls, "the retired /categories/ shape is a 308, never a canonical URL").not.toContain(
			`${BASE}/sk/categories/nosice-bicyklov`,
		);
		expect(urls).toContain(`${BASE}/sk/kontakt`);
	});
});

describe("the snow-chain shelf's pages by tyre size", () => {
	const pagesShard = async (id = "sk-pages-1") =>
		(await sitemapShardEntries(id))?.map((entry) => entry.url) ?? [];
	const stockedShelf = {
		ok: true as const,
		data: {
			categories: {
				edges: [
					{ node: { slug: "nosice-bicyklov", products: { edges: [{ node: { id: "p1" } }] } } },
					{ node: { slug: "snehove-retaze", products: { edges: [{ node: { id: "p2" } }] } } },
				],
				pageInfo: { hasNextPage: false, endCursor: "offset:2" },
			},
		},
	};
	const sells = (...codes: string[]) =>
		getShelfCodes.mockResolvedValue(codes.map((code) => ({ code, productId: `gid-${code}`, slug: code })));

	it("lists a rim and the sizes at least two products on sale fit, below the shelf's own address", async () => {
		serve(
			(after) => productPage(after),
			() => stockedShelf,
		);
		sells("N16075", "N17143");

		const urls = await pagesShard();

		expect(urls).toContain(`${BASE}/sk/snehove-retaze`);
		expect(urls).toContain(`${BASE}/sk/snehove-retaze/r16`);
		expect(urls).toContain(`${BASE}/sk/snehove-retaze/205-60-r16`);
		expect(getShelfCodes).toHaveBeenCalledWith("snehove-retaze", "sk-eur");
		const tyrePages = urls.filter((url) => url.startsWith(`${BASE}/sk/snehove-retaze/`));
		expect(new Set(tyrePages).size).toBe(tyrePages.length);
	});

	it("lists none while only one product fits: that page is not indexed, so it is not advertised", async () => {
		serve(
			(after) => productPage(after),
			() => stockedShelf,
		);
		sells("N16075");

		expect((await pagesShard()).filter((url) => url.includes("/snehove-retaze/"))).toEqual([]);
	});

	it("lists none where the shelf itself is not a page of the market, and does not ask what it sells", async () => {
		serve((after) => productPage(after));
		sells("N16075", "N17143");

		expect((await pagesShard()).filter((url) => url.includes("/snehove-retaze"))).toEqual([]);
		expect(getShelfCodes).not.toHaveBeenCalled();
	});

	it("is shorter, and not an error, while the shelf's products cannot be read", async () => {
		serve(
			(after) => productPage(after),
			() => stockedShelf,
		);
		getShelfCodes.mockRejectedValue(new Error("[Listing] product codes unavailable"));
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		const urls = await pagesShard();

		expect(urls).toContain(`${BASE}/sk`);
		expect(urls).toContain(`${BASE}/sk/snehove-retaze`);
		expect(urls.filter((url) => url.includes("/snehove-retaze/"))).toEqual([]);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("tyre-size pages left out of the pages shard"));
		warn.mockRestore();
	});
});

describe("the brand pages", () => {
	const pagesShard = async (id = "sk-pages-1") =>
		(await sitemapShardEntries(id))?.map((entry) => entry.url) ?? [];

	it("lists the index and one page for each maker the channel sells, by slug", async () => {
		serve((after) => productPage(after));
		stockedBrandSlugs.mockResolvedValue(new Set(["yakima", "thule", "menabo"]));

		const urls = await pagesShard();

		expect(urls).toEqual(
			expect.arrayContaining([
				`${BASE}/sk/znacky`,
				`${BASE}/sk/znacky/menabo`,
				`${BASE}/sk/znacky/thule`,
				`${BASE}/sk/znacky/yakima`,
			]),
		);
		const brands = urls.filter((url) => url.includes("/znacky"));
		expect(brands, "the index first, then the makers in slug order").toEqual([
			`${BASE}/sk/znacky`,
			`${BASE}/sk/znacky/menabo`,
			`${BASE}/sk/znacky/thule`,
			`${BASE}/sk/znacky/yakima`,
		]);
		expect(stockedBrandSlugs).toHaveBeenCalledWith("sk-eur");
	});

	it("lists nothing of the kind for a channel that sells no maker: the page would be an empty list", async () => {
		serve((after) => productPage(after));
		stockedBrandSlugs.mockResolvedValue(new Set<string>());

		expect((await pagesShard()).filter((url) => url.includes("/znacky"))).toEqual([]);
	});

	it("is shorter, and not an error, while the makers cannot be counted", async () => {
		serve((after) => productPage(after));
		stockedBrandSlugs.mockRejectedValue(new Error("[Brands] counts unavailable"));
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		const urls = await pagesShard();

		expect(urls).toContain(`${BASE}/sk`);
		expect(urls).toContain(`${BASE}/sk/nosice-bicyklov`);
		expect(urls.filter((url) => url.includes("/znacky"))).toEqual([]);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("brand pages left out of the pages shard"));
		warn.mockRestore();
	});

	it("gives the brand pages no lastmod: the only timestamp here is the moment the shard was built", async () => {
		serve((after) => productPage(after));
		stockedBrandSlugs.mockResolvedValue(new Set(["thule"]));

		const entries = (await sitemapShardEntries("sk-pages-1")) ?? [];
		const brandEntries = entries.filter((entry) => entry.url.includes("/znacky"));

		expect(brandEntries).toHaveLength(2);
		for (const entry of brandEntries) expect(entry.lastModified).toBeUndefined();
	});
});

describe("category URLs", () => {
	it("lists every stocked category at the root — the catalogue's, the accessory buckets and the sub-categories", async () => {
		serve(
			(after) => productPage(after, 0),
			() => ({
				ok: true as const,
				data: {
					categories: {
						edges: [
							{ node: { slug: "nosice-bicyklov", products: { edges: [{ node: { id: "p1" } }] } } },
							{
								node: {
									slug: "nosice-bicyklov-na-tazne-zariadenie",
									products: { edges: [{ node: { id: "p1" } }] },
								},
							},
							{
								node: {
									slug: "prislusenstvo-k-stresnym-boxom",
									products: { edges: [{ node: { id: "p1" } }] },
								},
							},
							{ node: { slug: "thule-stresne-nosice", products: { edges: [] } } },
						],
						pageInfo: { hasNextPage: false, endCursor: "offset:4" },
					},
				},
			}),
		);

		const urls = (await sitemap()).map((entry) => entry.url);

		expect(urls).toContain(`${BASE}/sk/nosice-bicyklov`);
		expect(urls).toContain(`${BASE}/sk/nosice-bicyklov-na-tazne-zariadenie`);
		expect(urls).toContain(`${BASE}/sk/prislusenstvo-k-stresnym-boxom`);
		expect(urls, "an empty category is thin content, not a canonical URL").not.toContain(
			`${BASE}/sk/thule-stresne-nosice`,
		);
		expect(
			urls.filter((url) => url.includes("/categories/")),
			"no category URL carries the retired /categories/ segment",
		).toEqual([]);
	});

	/**
	 * Owner, 2026-10-06: a category created in Saleor gets its root URL with no edit and no deploy.
	 * The sitemap says what the proxy does — both ask the live category list — so it brings that
	 * list up to date before it writes a URL, and never lists a root the proxy would not serve.
	 */
	describe("created in Saleor after this build", () => {
		const stocked = (...slugs: string[]) => ({
			ok: true as const,
			data: {
				categories: {
					edges: slugs.map((slug) => ({ node: { slug, products: { edges: [{ node: { id: "p1" } }] } } })),
					pageInfo: { hasNextPage: false, endCursor: `offset:${slugs.length}` },
				},
			},
		});

		it("is listed at its root, and nowhere under /categories/", async () => {
			const { world } = installFakeSaleor();
			world.categories.push("kategoria-nova");
			serve(
				(after) => productPage(after, 0),
				() => stocked("kategoria-nova"),
			);

			const urls = (await sitemap()).map((entry) => entry.url);

			expect(urls).toContain(`${BASE}/sk/kategoria-nova`);
			expect(urls).not.toContain(`${BASE}/sk/categories/kategoria-nova`);
		});

		it("keeps /categories/ when the live list refused its root, because a product holds the slug", async () => {
			const { world } = installFakeSaleor();
			world.categories.push("kategoria-nova");
			world.products["kategoria-nova"] = ["sk-eur"];
			serve(
				(after) => productPage(after, 0),
				() => stocked("kategoria-nova"),
			);
			vi.spyOn(console, "warn").mockImplementation(() => {});

			const urls = (await sitemap()).map((entry) => entry.url);

			expect(urls).toContain(`${BASE}/sk/categories/kategoria-nova`);
			expect(urls).not.toContain(`${BASE}/sk/kategoria-nova`);
		});

		it("is still written when Saleor cannot be asked: the sitemap does not wait for it, or fail on it", async () => {
			installFakeSaleor({ down: true });
			vi.spyOn(console, "log").mockImplementation(() => {});
			serve(
				(after) => productPage(after, 0),
				() => stocked("kategoria-nova", "nosice-bicyklov"),
			);

			const urls = (await sitemap()).map((entry) => entry.url);

			expect(urls).toContain(`${BASE}/sk/categories/kategoria-nova`);
			expect(urls).toContain(`${BASE}/sk/nosice-bicyklov`);
		});
	});
});

describe("a connection that cannot end", async () => {
	it("throws when the cursor stops advancing", async () => {
		// The API pins `endCursor` at the page it just served. Without a guard this
		// asks for the same page forever and the array grows until the process dies.
		serve((after) => {
			const page = productPage(after);
			return {
				...page,
				data: {
					products: { ...page.data.products, pageInfo: { hasNextPage: true, endCursor: "offset:100" } },
				},
			};
		});

		await expect(sitemap()).rejects.toThrow(/cursor did not advance past offset:100/);
	});

	it("throws when the cursor repeats a position it already served", async () => {
		// A two-cycle: a → b → a. Each step advances, so an `after !== endCursor`
		// check alone would loop; only the set of cursors already followed sees it.
		const cycle = ["offset:100", "offset:200", "offset:100"];
		let step = 0;
		serve((after) => {
			const page = productPage(after);
			const endCursor = cycle[Math.min(step++, cycle.length - 1)];
			return {
				...page,
				data: { products: { ...page.data.products, pageInfo: { hasNextPage: true, endCursor } } },
			};
		});

		await expect(sitemap()).rejects.toThrow(/cursor offset:100 repeated/);
	});

	it("throws when hasNextPage is claimed with no cursor to follow", async () => {
		serve((after) => {
			const page = productPage(after);
			return {
				...page,
				data: { products: { ...page.data.products, pageInfo: { hasNextPage: true, endCursor: null } } },
			};
		});

		await expect(sitemap()).rejects.toThrow(/hasNextPage with no cursor/);
	});

	it("throws rather than serving what it collected when a page mid-walk fails", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		serve((after) =>
			offsetOf(after) >= 300
				? { ok: false as const, error: { type: "network", message: "ECONNRESET", isRetryable: true } }
				: productPage(after),
		);

		await expect(sitemap()).rejects.toThrow(/product page 4 did not resolve/);
		vi.restoreAllMocks();
	});
});

/**
 * The category walk used to be a bare `first: 100` with no `pageInfo` selected
 * at all, so it could not detect its own truncation — the exact failure S1
 * removed from the product walk and left here. Thirty categories exist today,
 * so it was latent; a bare cap is only ever latent until the catalogue grows.
 */
describe("categories are walked to the end too", async () => {
	it("follows the category cursor past the first page", async () => {
		const CATEGORY_COUNT = 250;
		serve(
			(after) => productPage(after, 0),
			(after) => {
				const start = offsetOf(after);
				const end = Math.min(start + PAGE_SIZE, CATEGORY_COUNT);
				return {
					ok: true as const,
					data: {
						categories: {
							edges: Array.from({ length: end - start }, (_, i) => ({
								node: { slug: `kategoria-${start + i + 1}`, products: { edges: [{ node: { id: "p1" } }] } },
							})),
							pageInfo: { hasNextPage: end < CATEGORY_COUNT, endCursor: `offset:${end}` },
						},
					},
				};
			},
		);

		const entries = await sitemap();
		// `kategoria-N` is in neither list in src/config/categories.ts, and no Saleor endpoint is
		// set here for the live category list to learn them from — so these keep the `/categories/`
		// shape, which is worth pinning: the sitemap says the same thing the breadcrumbs and the
		// proxy do, because all three call categoryUrl(), and the proxy only routes a root URL it
		// has in its set.
		const categoryUrls = entries.filter((entry) => entry.url.startsWith(`${BASE}/sk/categories/kategoria-`));

		expect(categoryUrls).toHaveLength(CATEGORY_COUNT);
		expect(categoryUrls.at(-1)?.url).toBe(`${BASE}/sk/categories/kategoria-250`);
	});

	it("throws rather than truncating when a category page fails mid-walk", async () => {
		serve(
			(after) => productPage(after, 0),
			(after) =>
				offsetOf(after) === 0
					? {
							ok: true as const,
							data: {
								categories: {
									edges: [
										{ node: { slug: "nosice-bicyklov", products: { edges: [{ node: { id: "p1" } }] } } },
									],
									pageInfo: { hasNextPage: true, endCursor: "offset:100" },
								},
							},
						}
					: { ok: false as const, error: { type: "network", message: "socket hang up" } },
		);

		await expect(sitemap()).rejects.toThrow(/category page 2 did not resolve/);
	});

	it("throws when the category cursor cycles back to a position it already served", async () => {
		// The cursor has to CYCLE, not stall: a cursor that repeats the one it was
		// just given trips the "did not advance" guard first. This alternates
		// 100 → 200 → 100, which advances every step and still never terminates.
		const cycle: Record<string, string> = {
			"": "offset:100",
			"offset:100": "offset:200",
			"offset:200": "offset:100",
		};
		serve(
			(after) => productPage(after, 0),
			(after) => ({
				ok: true as const,
				data: {
					categories: {
						edges: [{ node: { slug: "nosice-bicyklov", products: { edges: [{ node: { id: "p1" } }] } } }],
						pageInfo: { hasNextPage: true, endCursor: cycle[after ?? ""] },
					},
				},
			}),
		);

		await expect(sitemap()).rejects.toThrow(/cursor offset:100 repeated/);
	});
});

/**
 * The static entries are derived, not listed.
 *
 * `SK_ONLY_PATHS` was a hand-written table guarded by `market === "sk"`, with a comment
 * saying those routes "call notFound() for any other channel". Seven of the eight had
 * since gained approved copy in all twelve markets, so the table and the application
 * disagreed — silently, because only `sk` is live and nothing else was ever generated.
 * It would have surfaced as eleven sitemaps missing their legal pages on the first
 * foreign launch.
 */
describe("sitemap — static paths follow route-policy", async () => {
	// The real function, not a copy of it. A CMS route now also has to be PUBLISHED, so
	// the availability read is stubbed: `published` holds the markets whose CMS document
	// exists, and each case sets it.
	const published = new Set<string>();

	async function derived(market: string, cmsMarkets: readonly string[] = ["sk"]): Promise<string[]> {
		published.clear();
		for (const m of cmsMarkets) published.add(m);
		vi.resetModules();
		vi.doMock("@/lib/cms/availability", () => ({
			cmsRouteAvailable: async (channel: string) => published.has(REVERSE_MAP[channel] ?? ""),
		}));
		const { staticPathsFor } = await import("./sitemap");
		return [...(await staticPathsFor(market))];
	}

	// Exactly what the removed constant listed, so today's SK sitemap is unchanged.
	const OLD_SK_ONLY_PATHS = [
		"/obchodne-podmienky",
		"/reklamacie-a-vratenie",
		"/odstupenie-od-zmluvy",
		"/ochrana-osobnych-udajov",
		"/cookies",
		"/doprava-a-platba",
		"/kontakt",
		"/o-nas",
		"/poradna",
	];

	it("still produces every path the hand-written SK table produced", async () => {
		const sk = await derived("sk");
		for (const path of OLD_SK_ONLY_PATHS) {
			expect(sk, `sk lost ${path}`).toContain(path);
		}
	});

	it("adds the printable model form, which the old table omitted", async () => {
		// It is indexable, it exists in every market with approved copy, and it was
		// missing from the sitemap entirely.
		expect(await derived("sk")).toContain("/odstupenie-od-zmluvy/vzorovy-formular");
	});

	it("gives the other markets their seven legal pages", async () => {
		for (const market of ["cz", "de", "at", "pl", "hu", "it", "fr", "es", "ro", "us", "ca"]) {
			const paths = await derived(market);
			for (const path of [
				"/kontakt",
				"/doprava-a-platba",
				"/reklamacie-a-vratenie",
				"/odstupenie-od-zmluvy",
				"/obchodne-podmienky",
				"/ochrana-osobnych-udajov",
				"/cookies",
			]) {
				expect(paths, `${market} is missing ${path}`).toContain(path);
			}
		}
	});

	it("keeps the CMS pages to the markets route-policy actually lists", async () => {
		expect(await derived("sk")).toContain("/o-nas");
		for (const market of ["cz", "de", "us", "ca"]) {
			expect(await derived(market), `${market} must not advertise an unpublished /o-nas`).not.toContain(
				"/o-nas",
			);
			expect(await derived(market)).not.toContain("/poradna");
		}
	});

	it("never advertises a private or non-indexable route", async () => {
		for (const market of ["sk", "de", "us"]) {
			const paths = await derived(market);
			for (const forbidden of ["/search", "/cart", "/account", "/login", "/garage", "/konfigurator"]) {
				expect(paths, `${market} advertises ${forbidden}`).not.toContain(forbidden);
			}
		}
	});
});

/**
 * The sitemap follows publication, not only route support.
 *
 * `staticPathsFor` read `route-policy` alone, so a CMS page that had been unpublished —
 * or published with no body for the market — stayed in the sitemap while the navigation
 * correctly dropped it. The two disagreed, and the sitemap was the one inviting a
 * crawler to a 404.
 */
describe("sitemap — CMS entries follow the CMS", () => {
	const published = new Set<string>();

	async function pathsFor(market: string, cmsMarkets: readonly string[]): Promise<string[]> {
		published.clear();
		for (const m of cmsMarkets) published.add(m);
		vi.resetModules();
		vi.doMock("@/lib/cms/availability", () => ({
			cmsRouteAvailable: async (channel: string) => published.has(REVERSE_MAP[channel] ?? ""),
		}));
		const { staticPathsFor } = await import("./sitemap");
		return [...(await staticPathsFor(market))];
	}

	it("lists /o-nas while it is published", async () => {
		expect(await pathsFor("sk", ["sk"])).toContain("/o-nas");
	});

	it("drops /o-nas once it is unpublished, even though the route still exists", async () => {
		const paths = await pathsFor("sk", []);
		expect(paths).not.toContain("/o-nas");
		expect(paths).not.toContain("/poradna");
		// …and the static legal pages are untouched: they are not CMS routes.
		expect(paths).toContain("/kontakt");
		expect(paths).toContain("/obchodne-podmienky");
	});

	it("lists the pages of ratings only while the CMS has them switched on", async () => {
		vi.stubEnv("MAKY_REVIEWS_MARKETS", "sk");
		const withRatings = async (shop: boolean, state: string) => {
			vi.doMock("@/lib/reviews/settings", () => ({
				marketWith: async () => (shop ? {} : null),
				reviewsState: async () => ({ state }),
			}));
			return pathsFor("sk", []);
		};
		expect(await withRatings(true, "on")).toEqual(
			expect.arrayContaining(["/hodnotenie-obchodu", "/ako-overujeme-hodnotenia"]),
		);
		expect(await withRatings(false, "on")).not.toContain("/hodnotenie-obchodu");
		expect(await withRatings(false, "unavailable")).not.toContain("/ako-overujeme-hodnotenia");
		vi.doUnmock("@/lib/reviews/settings");
		vi.unstubAllEnvs();
	});

	it("never asks the CMS about a market that does not support the route", async () => {
		// `de` has no CMS route in policy, so availability must not even be consulted —
		// and the German sitemap must not gain /o-nas just because sk published one.
		expect(await pathsFor("de", ["sk", "de"])).not.toContain("/o-nas");
	});
});

/**
 * The CFM vehicle pages.
 *
 * The gate that matters is not "is it indexable" — `indexable: true` is set on all 1 475
 * pages CFM delivered, the one it deliberately held back included. The gate is `state`,
 * plus editorial text. These fixtures are shaped after the real delivery so that the
 * distinction is actually exercised rather than described.
 */
function catalogStatus(language: string | null) {
	return {
		mode: language ? ("file" as const) : ("disabled" as const),
		unavailableReason: null,
		language,
		generatedAt: "2026-09-12T13:06:29.526422+00:00",
		pageCount: 0,
		sha256: null,
	};
}

type FixturePage = {
	urlPath: string;
	state: "draft" | "published";
	indexable: boolean;
	hasEditorialText: boolean;
};

function catalogView(language: string, pages: readonly FixturePage[]) {
	const byUrlPath = new Map(
		pages.map((p) => [
			p.urlPath,
			{
				vehicleId: `veh:${p.urlPath}`,
				kind: "generation" as const,
				name: p.urlPath,
				urlPath: p.urlPath,
				parentId: null,
				page: { publicId: `pg:${p.urlPath}`, kind: "vehicle_generation" as const, ...p },
			},
		]),
	);
	return { ready: true as const, tree: { byUrlPath }, status: catalogStatus(language) };
}

/** The real delivery in miniature: published+text, published+no text, and the held-back draft. */
const DELIVERY: readonly FixturePage[] = [
	{ urlPath: "/stresne-nosice/bmw", state: "published", indexable: true, hasEditorialText: true },
	{
		urlPath: "/stresne-nosice/skoda/octavia-combi",
		state: "published",
		indexable: true,
		hasEditorialText: true,
	},
	{ urlPath: "/stresne-nosice/thin", state: "published", indexable: true, hasEditorialText: false },
	{ urlPath: "/stresne-nosice/lynk-co/01", state: "draft", indexable: true, hasEditorialText: false },
	{ urlPath: "/stresne-nosice/noindex", state: "published", indexable: false, hasEditorialText: true },
];

describe("the vehicle pages", () => {
	const vehicleUrls = (entries: Awaited<ReturnType<typeof sitemap>>) =>
		// A page the English artifact publishes under the Slovak root is listed at the market's own root
		// (`/us/roof-racks/…`), the address that serves it; `/us/stresne-nosice/…` is a 301 there.
		entries.map((e) => e.url).filter((u) => /\/(stresne-nosice|roof-racks)\//.test(u));

	/**
	 * 2026-10-01: CFM's Thule data brought the Subaru Legacy BP generation back into the fitment
	 * tree — a node with a URL and a published page — while the storefront still answers that URL
	 * with a 301 to BH (RELEASE-4). The tree is built from fitment, so the node is there and the
	 * page is indexable; the sitemap must not advertise an address that redirects.
	 */
	it("never advertises a page that is retired and redirects", async () => {
		serve((after) => productPage(after, 0));
		loadCatalogView.mockResolvedValue(
			catalogView("sk", [
				...DELIVERY,
				{
					urlPath: "/stresne-nosice/subaru/legacy-kombi/bp",
					state: "published",
					indexable: true,
					hasEditorialText: true,
				},
				{
					urlPath: "/stresne-nosice/subaru/legacy-kombi/bh",
					state: "published",
					indexable: true,
					hasEditorialText: true,
				},
			]),
		);

		const urls = vehicleUrls(await sitemap());
		expect(urls).not.toContain(`${BASE}/sk/stresne-nosice/subaru/legacy-kombi/bp`);
		// Its replacement is an ordinary page and stays.
		expect(urls).toContain(`${BASE}/sk/stresne-nosice/subaru/legacy-kombi/bh`);
	});

	it("lists only pages that are published, indexable AND have text", async () => {
		serve((after) => productPage(after, 0));
		loadCatalogView.mockResolvedValue(catalogView("sk", DELIVERY));

		expect(vehicleUrls(await sitemap())).toEqual([
			`${BASE}/sk/stresne-nosice/bmw`,
			`${BASE}/sk/stresne-nosice/skoda/octavia-combi`,
		]);
	});

	/**
	 * The trap CFM named explicitly. `indexable` is true on the draft page too, so a
	 * sitemap that filtered on it would advertise a page with no Slovak text that the
	 * route itself refuses to serve.
	 */
	it("never advertises the page CFM held back, though it is flagged indexable", async () => {
		serve((after) => productPage(after, 0));
		loadCatalogView.mockResolvedValue(catalogView("sk", DELIVERY));

		const urls = await sitemap();
		expect(urls.map((e) => e.url)).not.toContain(`${BASE}/sk/stresne-nosice/lynk-co/01`);
	});

	/**
	 * Each market reads its OWN language's artifact, and a market whose language has no
	 * artifact gets no vehicle pages rather than somebody else's.
	 *
	 * This replaced a test that asserted the opposite shape — that one snapshot was
	 * checked against one market's language. The loader is locale-aware now, so the
	 * question moved: not "does this snapshot match" but "was the right one asked for".
	 */
	it("asks for each market's own language, and serves nothing when it is missing", async () => {
		process.env.MAKY_LIVE_MARKETS = "sk,de";
		process.env.MAKY_INDEXABLE_MARKETS = "sk,de";
		serve((after) => productPage(after, 0));
		// Slovak has an artifact; German does not.
		loadCatalogView.mockImplementation(async (language: string) =>
			language === "sk"
				? catalogView("sk", DELIVERY)
				: { ready: false, reason: `no artifact for ${language}`, status: catalogStatus(null) },
		);

		const urls = vehicleUrls(await sitemap());
		expect(urls.every((u) => u.startsWith(`${BASE}/sk/`))).toBe(true);
		expect(urls.some((u) => u.startsWith(`${BASE}/de/`))).toBe(false);

		// `de-DE` must have been asked for as `de`, never as `sk` or `de-DE`.
		const asked = loadCatalogView.mock.calls.map((c: unknown[]) => c[0]);
		expect(new Set(asked)).toEqual(new Set(["sk", "de"]));
	});

	/** Two markets on one language share one artifact: CFM publishes one English text. */
	it("serves both English markets from the single en artifact", async () => {
		process.env.MAKY_LIVE_MARKETS = "us,ca";
		process.env.MAKY_INDEXABLE_MARKETS = "us,ca";
		serve((after) => productPage(after, 0));
		loadCatalogView.mockImplementation(async (language: string) =>
			language === "en"
				? catalogView("en", DELIVERY)
				: { ready: false, reason: "none", status: catalogStatus(null) },
		);

		const urls = vehicleUrls(await sitemap());
		expect(urls.some((u) => u.startsWith(`${BASE}/us/`))).toBe(true);
		expect(urls.some((u) => u.startsWith(`${BASE}/ca/`))).toBe(true);
		expect(urls).toContain(`${BASE}/us/roof-racks/bmw`);
		expect(urls.some((u) => u.includes("/stresne-nosice/"))).toBe(false);
		expect(new Set(loadCatalogView.mock.calls.map((c: unknown[]) => c[0]))).toEqual(new Set(["en"]));
	});

	/** A switched-off feature is not a truncated catalogue: the rest of the sitemap stands. */
	it("yields nothing, and breaks nothing, when no snapshot is configured", async () => {
		serve((after) => productPage(after, 3));
		loadCatalogView.mockResolvedValue({ ready: false, reason: "off", status: catalogStatus(null) });

		const entries = await sitemap();
		expect(vehicleUrls(entries)).toEqual([]);
		expect(entries.some((e) => e.url === `${BASE}/sk`)).toBe(true);
		expect(entries.filter((e) => e.priority === PRODUCT_PRIORITY)).toHaveLength(3);
	});
});

/**
 * COMMERCE-2 M5: one file may hold 50 000 URLs and 50 MB, and Google ignores a sitemap past
 * either. `/sitemap.xml` is now an index over per-market shards of at most 40 000.
 */
describe("the sitemap index and its shards", () => {
	it("cuts shards at 40 000, leaving room under Google's 50 000", () => {
		expect(MAX_URLS_PER_SITEMAP).toBe(40_000);
		expect(planShards("sk", "products", 0)).toEqual([]);
		expect(planShards("sk", "products", 1).map((shard) => shard.urls)).toEqual([1]);
		expect(planShards("sk", "products", 40_000).map((shard) => shard.urls)).toEqual([40_000]);
		expect(planShards("sk", "products", 40_001).map((shard) => [shard.id, shard.urls])).toEqual([
			["sk-products-1", 40_000],
			["sk-products-2", 1],
		]);
	});

	it("lists one shard per kind for today's Slovak catalogue, and nothing for a preview market", async () => {
		process.env.MAKY_LIVE_MARKETS = "sk";
		process.env.MAKY_INDEXABLE_MARKETS = "sk";
		serve((after) => productPage(after));
		loadCatalogView.mockResolvedValue(catalogView("sk", DELIVERY));

		const shards = await sitemapShards();
		expect(shards.map((shard) => shard.id)).toEqual(["sk-pages-1", "sk-products-1", "sk-vehicles-1"]);
		expect(shards.find((shard) => shard.kind === "products")?.urls).toBe(CATALOGUE_SIZE);
		expect(shards.some((shard) => shard.market !== "sk")).toBe(false);
	});

	it("plans the index from a count, without walking a single product page", async () => {
		process.env.MAKY_LIVE_MARKETS = "sk";
		process.env.MAKY_INDEXABLE_MARKETS = "sk";
		serve((after) => productPage(after));
		loadCatalogView.mockResolvedValue(catalogView("sk", DELIVERY));

		const shards = await sitemapShards();

		// The whole point of the fix: the index asked Saleor how many products there are and
		// never asked for one. Walking them cost 74 s across twelve markets and cached nothing —
		// a page of that query carries every product's translation, category, attributes and
		// variants, which is over Next's 2 MB Data Cache limit, so `revalidate` stored nothing.
		expect(productCountCalls()).toBe(1);
		expect(productPageCalls()).toBe(0);
		// And the plan is the same one the walk produced.
		expect(shards.find((shard) => shard.kind === "products")?.urls).toBe(CATALOGUE_SIZE);
	});

	it("falls back to the walk when the count claims more than one shard", async () => {
		process.env.MAKY_LIVE_MARKETS = "sk";
		process.env.MAKY_INDEXABLE_MARKETS = "sk";
		// Abroad the count is an UPPER BOUND — the exact-locale boundary drops products whose
		// translation is incomplete. While the answer fits one shard an over-count is harmless.
		// Past that it could invent a shard with nothing in it, and the index would advertise a
		// URL that 404s, so the exact walk decides instead.
		serve((after) => productPage(after, 45_000), undefined, 45_000);

		const shards = (await sitemapShards()).filter((shard) => shard.kind === "products");
		expect(shards.map((shard) => shard.urls)).toEqual([40_000, 5_000]);
		expect(productPageCalls()).toBeGreaterThan(0);
	});

	it("falls back to the walk when Saleor cannot answer the count", async () => {
		process.env.MAKY_LIVE_MARKETS = "sk";
		process.env.MAKY_INDEXABLE_MARKETS = "sk";
		executePublicGraphQL.mockImplementation((document: unknown, options: { variables: Variables }) => {
			if (document === SitemapProductCountDocument)
				return Promise.resolve({ ok: false, error: { kind: "network" } });
			if (document === SitemapProductsDocument) return Promise.resolve(productPage(options.variables.after));
			return Promise.resolve(categoriesResult);
		});
		loadCatalogView.mockResolvedValue(catalogView("sk", DELIVERY));

		// An index built on a failed count is worse than a slow one.
		const shards = await sitemapShards();
		expect(shards.find((shard) => shard.kind === "products")?.urls).toBe(CATALOGUE_SIZE);
		expect(productPageCalls()).toBeGreaterThan(0);
	});

	it("splits a catalogue past the limit and loses nothing across the boundary", async () => {
		const size = 85_000;
		serve((after) => productPage(after, size));

		const shards = (await sitemapShards()).filter((shard) => shard.kind === "products");
		expect(shards.map((shard) => shard.urls)).toEqual([40_000, 40_000, 5_000]);

		const urls: string[] = [];
		for (const shard of shards)
			urls.push(...((await sitemapShardEntries(shard.id)) ?? []).map((entry) => entry.url));
		expect(urls).toHaveLength(size);
		expect(new Set(urls).size).toBe(size);
	});

	it("serves exactly the URLs the single file used to list, as the union of its shards", async () => {
		serve((after) => productPage(after));
		loadCatalogView.mockResolvedValue(catalogView("sk", DELIVERY));

		const union: string[] = [];
		for (const shard of await sitemapShards()) {
			union.push(...((await sitemapShardEntries(shard.id)) ?? []).map((entry) => entry.url));
		}
		expect(new Set(union)).toEqual(new Set((await sitemap()).map((entry) => entry.url)));
		expect(union).toHaveLength((await sitemap()).length);
	});

	it("answers null — a 404 — for anything that is not a shard of a live market", async () => {
		serve((after) => productPage(after, 3));
		for (const id of [
			"sk-products-2",
			"sk-products-0",
			"cz-products-1",
			"sk-images-1",
			"sk-products",
			"../x",
			"",
		]) {
			expect(await sitemapShardEntries(id), id).toBeNull();
		}
		expect(await sitemapShardEntries("sk-products-1")).toHaveLength(3);
	});

	it("writes a <urlset> byte for byte as Next's metadata route did", () => {
		const entries = [
			{ url: `${BASE}/sk`, changeFrequency: "daily" as const, priority: 1 },
			{
				url: `${BASE}/sk/produkt-1`,
				lastModified: new Date("2026-09-01T08:00:00+00:00"),
				changeFrequency: "weekly" as const,
				priority: 0.6,
			},
			{ url: `${BASE}/sk/stresne-nosice/bmw`, changeFrequency: "monthly" as const, priority: 0.5 },
		];
		expect(renderUrlset(entries)).toBe(resolveSitemap(entries));
	});

	it("keeps a full shard of long URLs far under 50 MB", () => {
		const url = `${BASE}/sk/${"x".repeat(200)}`;
		const entries = Array.from({ length: MAX_URLS_PER_SITEMAP }, (_, i) => ({
			url: `${url}-${i}`,
			lastModified: new Date("2026-09-01T08:00:00Z"),
			changeFrequency: "weekly" as const,
			priority: 0.6,
		}));
		expect(Buffer.byteLength(renderUrlset(entries))).toBeLessThan(20 * 1024 * 1024);
	});

	it("names each shard by its absolute URL in the index", () => {
		expect(renderSitemapIndex(planShards("sk", "pages", 5))).toBe(
			'<?xml version="1.0" encoding="UTF-8"?>\n' +
				'<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
				`<sitemap>\n<loc>${BASE}/sitemaps/sk-pages-1.xml</loc>\n</sitemap>\n` +
				"</sitemapindex>\n",
		);
	});

	it("tags every cached Saleor read behind a shard with its channel, and keeps the walk out of the cache", async () => {
		process.env.MAKY_LIVE_MARKETS = "sk,cz";
		process.env.MAKY_INDEXABLE_MARKETS = "sk,cz";
		serve((after) => productPage(after, 3));

		await sitemapShards();
		await sitemapShardEntries("sk-products-1");
		await sitemapShardEntries("cz-products-1");

		const tagged = new Set<string>();
		for (const call of executePublicGraphQL.mock.calls) {
			const options = call[1] as { tags?: string[]; cache?: string; revalidate?: number };
			if (call[0] === SitemapProductsDocument && options.cache === "no-store") {
				// A WALK is kept whole in the snapshot, so it must not also fill the shared page cache.
				expect(options.tags).toBeUndefined();
				expect(options.revalidate).toBeUndefined();
				continue;
			}
			// Everything else (categories, the count, the index's first page) is small, cached and tagged.
			expect(options.tags).toHaveLength(1);
			tagged.add(options.tags![0]!);
		}
		expect(tagged).toEqual(new Set(["sitemap:sk-eur", "sitemap:cz-czk"]));
		// And the walk really did run uncached, or the loop above proved nothing about it.
		expect(
			executePublicGraphQL.mock.calls.some(
				(call) => call[0] === SitemapProductsDocument && (call[1] as { cache?: string }).cache === "no-store",
			),
		).toBe(true);
	});
});

/**
 * A market's sitemap must list the URLs THAT market serves.
 *
 * Abroad the product URL is the translated slug CFM allocates (PUBLIC_MARKET_URL_V2) and the
 * product exists there only if the exact-locale boundary accepts its translation. A sitemap
 * built from the base slug would publish Slovak URLs to Austria and advertise pages that
 * answer with the not-found body — the same class of defect as the indexable-URL generator.
 */
describe("a foreign market's sitemap is written in that market's own URLs", () => {
	const DE_AT_DESCRIPTION = '{"blocks":[{"type":"paragraph","data":{"text":"DE_AT"}}]}';

	/** One product node as the localized query returns it. */
	const node = (slug: string, translated: Record<string, unknown> | null) => ({
		node: {
			name: "Strešný nosič (SK base row)",
			slug,
			updatedAt: "2026-09-18T00:00:00Z",
			translation: translated,
			category: { slug: "nordrive-stresne-nosice", translation: { name: "Nordrive Dachträger" } },
			attributes: [],
			variants: [{ selectionAttributes: [], nonSelectionAttributes: [] }],
		},
	});

	const complete = (slug: string) => ({
		name: "Dachträger",
		slug,
		description: DE_AT_DESCRIPTION,
		seoTitle: "Dachträger kaufen",
		seoDescription: "Dachträger – Beschreibung",
	});

	function serveAustria(products: unknown[], categoryTranslated = true) {
		serve(
			() => ({ ok: true, data: { products: { edges: products, pageInfo: { hasNextPage: false } } } }),
			() => ({
				ok: true,
				data: {
					categories: {
						edges: [
							{
								node: {
									name: "Strešné nosiče",
									slug: "stresne-nosice",
									products: { edges: [{ node: { id: "p1" } }] },
									translation: categoryTranslated
										? {
												name: "Dachträger",
												slug: "dachtraeger",
												description: DE_AT_DESCRIPTION,
												seoTitle: "Dachträger",
												seoDescription: "Dachträger für Ihr Auto",
											}
										: null,
								},
							},
						],
						pageInfo: { hasNextPage: false },
					},
				},
			}),
		);
	}

	beforeEach(() => {
		process.env.MAKY_LIVE_MARKETS = "at";
		process.env.MAKY_INDEXABLE_MARKETS = "at";
	});

	it("asks in the market's own language and publishes the translated slug", async () => {
		serveAustria([node("stresny-nosic-sk", complete("dachtrager-neu"))]);

		const urls = productUrls(await sitemap());

		expect(urls).toEqual([`${BASE}/at/dachtrager-neu`]);
		const variables = executePublicGraphQL.mock.calls.find(
			(call) => call[0] === SitemapProductsDocument,
		)![1] as { variables: Record<string, unknown> };
		expect(variables.variables).toMatchObject({ channel: "at-eur", lang: "DE_AT", localized: true });
	});

	it("leaves out a product the market cannot render — the boundary decides, not the sitemap", async () => {
		serveAustria([
			node("stresny-nosic-sk", complete("dachtrager-neu")),
			// Post-bulk, pre-slug: three fields written, no slug and no seoTitle.
			node("stresny-nosic-zwei", { ...complete("dachtrager-zwei"), slug: null, seoTitle: "" }),
			node("stresny-nosic-drei", null),
		]);

		expect(productUrls(await sitemap())).toEqual([`${BASE}/at/dachtrager-neu`]);
	});

	it("leaves out a category that has no page in this market, and localizes the one that has", async () => {
		serveAustria([], true);
		const withCategory = (await sitemap()).map((entry) => entry.url);
		expect(withCategory).toContain(`${BASE}/at/dachtraeger`);
		expect(withCategory).not.toContain(`${BASE}/at/stresne-nosice`);

		executePublicGraphQL.mockReset();
		serveAustria([], false);
		const withoutCategory = (await sitemap()).map((entry) => entry.url);
		expect(withoutCategory).not.toContain(`${BASE}/at/dachtraeger`);
	});

	it("never advertises a product shard whose every product fails the boundary (count > 0, entries 0)", async () => {
		// Saleor counts three products in the channel; none carries a translation the market can
		// render. The shard would 404 — so the index must not name it.
		serveAustria([node("a", null), node("b", { ...complete("b-de"), slug: null }), node("c", null)]);

		const shards = await sitemapShards();
		expect(shards.map((shard) => shard.id)).not.toContain("at-products-1");
		expect(await sitemapShardEntries("at-products-1")).toBeNull();
		// Every shard the index does name answers.
		for (const shard of shards) expect(await sitemapShardEntries(shard.id), shard.id).not.toBeNull();
	});

	it("plans a foreign shard from the count once the first page shows one publishable product", async () => {
		serveAustria([node("stresny-nosic-sk", complete("dachtrager-neu")), node("zwei", null)]);

		const shards = await sitemapShards();
		expect(shards.find((shard) => shard.id === "at-products-1")?.urls).toBe(2);
		// One page: the walk's own first page, not a walk.
		expect(productPageCalls()).toBe(1);
		expect(await sitemapShardEntries("at-products-1")).toHaveLength(1);
	});

	// 101 rows. No valid translation in the small sample, and the first publishable
	// product can be either side of the original page boundary.
	function serveLateTranslation(at: number, failFullPage = false) {
		const rows = Array.from({ length: 101 }, (_, i) =>
			node(`artikel-${i}`, i + 1 === at ? complete(`traeger-${at}`) : null),
		);
		executePublicGraphQL.mockImplementation((document: unknown, { variables }: { variables: Variables }) => {
			if (document === SitemapProductCountDocument)
				return Promise.resolve({ ok: true, data: { products: { totalCount: rows.length } } });
			if (document !== SitemapProductsDocument) throw new Error("unexpected query");
			if (failFullPage && variables.first === PAGE_SIZE)
				return Promise.resolve({ ok: false, error: { kind: "network" } });
			const start = offsetOf(variables.after);
			const end = start + variables.first;
			const edges = rows.slice(start, end);
			const pageInfo = { hasNextPage: end < rows.length, endCursor: `offset:${end}` };
			return Promise.resolve({ ok: true, data: { products: { edges, pageInfo } } });
		});
	}

	it("checks the original first page on an inconclusive sample, with one shared deadline", async () => {
		serveLateTranslation(100);
		const shards = await sitemapShards();
		expect(shards.find((shard) => shard.id === "at-products-1")?.urls).toBe(101);
		const reads = executePublicGraphQL.mock.calls.filter(([doc]) => doc === SitemapProductsDocument);
		expect(reads.map(([, options]) => options.variables.first)).toEqual([5, PAGE_SIZE]);
		expect(reads[0]![1].signal).toBeInstanceOf(AbortSignal);
		expect(reads[1]![1].signal).toBe(reads[0]![1].signal);
		expect(reads[1]![1]).toMatchObject({
			variables: { channel: "at-eur", lang: "DE_AT", localized: true, after: null },
			retry: false,
			tags: ["sitemap:at-eur"],
		});
	});

	it("still walks the entire catalogue when only row 101 is publishable", async () => {
		serveLateTranslation(101);
		const shards = await sitemapShards();
		expect(shards.find((shard) => shard.id === "at-products-1")?.urls).toBe(1);
		expect((await sitemapShardEntries("at-products-1"))?.map(({ url }) => url)).toEqual([
			`${BASE}/at/traeger-101`,
		]);
		expect(productPageCalls()).toBe(4); // two probes, two full walk pages, then the kept list
	});

	it("keeps the count on a failed second probe without a retry or a walk", async () => {
		serveLateTranslation(100, true);
		const shards = await sitemapShards();
		expect(shards.find((shard) => shard.id === "at-products-1")?.urls).toBe(101);
		expect(productPageCalls()).toBe(2);
	});

	it("a first page that does not load leaves the count standing, and is not asked for twice", async () => {
		executePublicGraphQL.mockImplementation((document: unknown) => {
			if (document === SitemapProductCountDocument)
				return Promise.resolve({ ok: true, data: { products: { totalCount: 9_157 } } });
			if (document === SitemapProductsDocument)
				return Promise.resolve({ ok: false, error: { kind: "network" } });
			return Promise.resolve(categoriesResult);
		});

		const shards = await sitemapShards();
		expect(shards.find((shard) => shard.id === "at-products-1")?.urls).toBe(9_157);
		expect(productPageCalls()).toBe(1);
		// Bounded: one attempt with a deadline, not the retry ladder.
		const options = executePublicGraphQL.mock.calls.find(
			(call) => call[0] === SitemapProductsDocument,
		)![1] as {
			retry?: boolean;
			signal?: AbortSignal;
		};
		expect(options.retry).toBe(false);
		expect(options.signal).toBeInstanceOf(AbortSignal);
	});

	it("walks a market once when two requests arrive while the cache is cold", async () => {
		// Every page answers on a later tick, as Saleor would: the second request arrives mid-walk.
		serve((after) => productPage(after, 950));
		const answer = executePublicGraphQL.getMockImplementation()!;
		executePublicGraphQL.mockImplementation(
			(...args: Parameters<typeof answer>) =>
				new Promise((resolve) => setTimeout(() => resolve(answer(...args)), 1)),
		);
		process.env.MAKY_LIVE_MARKETS = "sk";
		process.env.MAKY_INDEXABLE_MARKETS = "sk";

		const [a, b] = await Promise.all([
			sitemapShardEntries("sk-products-1"),
			sitemapShardEntries("sk-products-1"),
		]);
		expect(a).toHaveLength(950);
		expect(b).toEqual(a);
		// Ten pages, once — not twenty.
		expect(productPageCalls()).toBe(10);

		// The finished list is kept: the next request is answered from it, Saleor is not asked again.
		await sitemapShardEntries("sk-products-1");
		expect(productPageCalls()).toBe(10);
	});

	it("answers from the kept list after a catalogue event, and from the rebuilt one once it is complete", async () => {
		process.env.MAKY_LIVE_MARKETS = "sk";
		process.env.MAKY_INDEXABLE_MARKETS = "sk";
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-10-30T12:00:00Z"));
		try {
			serve((after) => productPage(after, 150));
			expect(await sitemapShardEntries("sk-products-1")).toHaveLength(150);
			expect(productPageCalls()).toBe(2);

			// Saleor gains ten products and says so. The shard does not wait for a walk to show them…
			serve((after) => productPage(after, 160));
			markSitemapStale("sk-eur");
			vi.setSystemTime(Date.now() + MIN_REFRESH_AFTER_EVENT_MS + 1);
			expect(await sitemapShardEntries("sk-products-1")).toHaveLength(150);

			// …they arrive with the rebuild, which replaced the list only because it was complete.
			await new Promise<void>((resolve) => setImmediate(resolve));
			expect(await sitemapShardEntries("sk-products-1")).toHaveLength(160);

			// And the index counts from the kept list, without a count query or a page.
			executePublicGraphQL.mockClear();
			const shards = await sitemapShards();
			expect(shards.find((shard) => shard.kind === "products")?.urls).toBe(160);
			expect(
				executePublicGraphQL.mock.calls.filter(
					(call) => call[0] === SitemapProductsDocument || call[0] === SitemapProductCountDocument,
				),
			).toHaveLength(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it("keeps the list it has when the rebuild cannot finish a walk", async () => {
		process.env.MAKY_LIVE_MARKETS = "sk";
		process.env.MAKY_INDEXABLE_MARKETS = "sk";
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-10-30T12:00:00Z"));
		try {
			serve((after) => productPage(after, 150));
			expect(await sitemapShardEntries("sk-products-1")).toHaveLength(150);

			// Page two never resolves: a short list must not replace the complete one.
			serve((after) =>
				after ? { ok: false, error: { type: "network", message: "x" } } : productPage(after, 150),
			);
			markSitemapStale("sk-eur");
			vi.setSystemTime(Date.now() + MIN_REFRESH_AFTER_EVENT_MS + 1);
			expect(await sitemapShardEntries("sk-products-1")).toHaveLength(150);
			await new Promise<void>((resolve) => setImmediate(resolve));
			expect(await sitemapShardEntries("sk-products-1")).toHaveLength(150);
		} finally {
			vi.useRealTimers();
		}
	});

	it("is ready before the first crawler: the boot warm-up builds every live market's list", async () => {
		process.env.MAKY_LIVE_MARKETS = "sk,cz";
		process.env.MAKY_INDEXABLE_MARKETS = "sk,cz";
		serve((after) => productPage(after, 150));

		await prewarmProductWalks();
		const walked = productPageCalls();
		expect(walked).toBe(4); // two pages for each of the two markets

		await sitemapShardEntries("sk-products-1");
		expect(productPageCalls()).toBe(walked);
	});

	it("keeps Slovakia on the base row, and does not ask for a translation there", async () => {
		process.env.MAKY_LIVE_MARKETS = "sk";
		process.env.MAKY_INDEXABLE_MARKETS = "sk";
		serve(() => ({
			ok: true,
			data: {
				products: {
					edges: [{ node: { name: "Strešný nosič", slug: "stresny-nosic-sk", updatedAt: null } }],
					pageInfo: { hasNextPage: false },
				},
			},
		}));

		expect(productUrls(await sitemap())).toEqual([`${BASE}/sk/stresny-nosic-sk`]);
		const variables = executePublicGraphQL.mock.calls.find(
			(call) => call[0] === SitemapProductsDocument,
		)![1] as { variables: Record<string, unknown> };
		expect(variables.variables).toMatchObject({ channel: "sk-eur", localized: false });
	});
});
