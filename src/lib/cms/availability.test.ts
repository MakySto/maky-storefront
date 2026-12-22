import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FAULT_CACHE_LIFE } from "@/lib/cache-fault";
import { CMS_PAGE_CACHE_LIFE } from "./cache-life";

/**
 * Navigation must follow the CMS, not a static table.
 *
 * The footer's comment said `/o-nas` "follows the CMS" while the code read only
 * `route-policy.ts`, so an unpublish changed the page and left the link. These tests
 * hold the two halves apart: the static gate decides whether the route is offered at
 * all, the CMS decides whether it is published right now, and an OUTAGE is neither.
 */

vi.mock("server-only", () => ({}));

// `"use cache"` is a directive Next compiles; under vitest it is only a string. What the cached
// function declares about itself is what these tests can see. (`vitest.setup.ts` makes both calls
// no-ops for every other test; this file replaces them to look at what is declared.)
const cacheLife = vi.fn();
const cacheTag = vi.fn();
vi.mock("next/cache", () => ({
	cacheLife: (...args: unknown[]) => cacheLife(...args),
	cacheTag: (...args: unknown[]) => cacheTag(...args),
}));

const fetchCmsPage = vi.fn();
vi.mock("@/lib/cms/client", () => ({ fetchCmsPage: (...args: unknown[]) => fetchCmsPage(...args) }));

const getMarketAssortment = vi.fn();
vi.mock("@/lib/market-assortment", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/market-assortment")>()),
	getMarketAssortment: (...args: unknown[]) => getMarketAssortment(...args),
}));

const stockedBrandSlugs = vi.fn();
vi.mock("@/lib/brands/catalog", () => ({
	stockedBrandSlugs: (...args: unknown[]) => stockedBrandSlugs(...args),
}));

const marketHasRoute = vi.fn();
vi.mock("@/lib/route-policy", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/route-policy")>()),
	marketHasRoute: (...args: unknown[]) => marketHasRoute(...args),
}));

/**
 * A `found` outcome carrying a real body.
 *
 * `{ page: {} }` used to be enough, because availability only looked at the status.
 * It now also asks whether the document has a body for this market, so a page stub
 * with no layout is no longer a page — which is the point of the check.
 */
const foundWithBody = () => ({
	status: "found",
	page: {
		id: "019fb008-504b-779e-ad3f-1ff353267c88",
		slug: "o-nas",
		layout: [
			{
				blockType: "richText",
				id: "b1",
				blockName: null,
				markets: null,
				content: {
					root: {
						type: "root",
						children: [
							{ type: "paragraph", children: [{ type: "text", text: "O nás", version: 1 }], version: 1 },
						],
					},
				},
			},
		],
	},
});

async function subject() {
	return import("./availability");
}

beforeEach(() => {
	vi.resetModules();
	cacheLife.mockReset();
	cacheTag.mockReset();
	fetchCmsPage.mockReset();
	marketHasRoute.mockReset();
	marketHasRoute.mockReturnValue(true);
	getMarketAssortment.mockReset();
	getMarketAssortment.mockResolvedValue({ state: "unknown" });
	stockedBrandSlugs.mockReset();
	stockedBrandSlugs.mockResolvedValue(new Set(["thule"]));
});

afterEach(() => vi.restoreAllMocks());

describe("cmsRouteAvailable", () => {
	it("published: the link is shown", async () => {
		fetchCmsPage.mockResolvedValue(foundWithBody());
		const { cmsRouteAvailable } = await subject();
		expect(await cmsRouteAvailable("sk-eur", "o-nas")).toBe(true);
	});

	it("unpublished: the link disappears from navigation", async () => {
		fetchCmsPage.mockResolvedValue({ status: "not-found" });
		const { cmsRouteAvailable } = await subject();
		expect(await cmsRouteAvailable("sk-eur", "o-nas")).toBe(false);
	});

	it("excluded from this market: the link disappears", async () => {
		fetchCmsPage.mockResolvedValue({ status: "market-mismatch", documentId: "x", markets: ["CZ"] });
		const { cmsRouteAvailable } = await subject();
		expect(await cmsRouteAvailable("sk-eur", "o-nas")).toBe(false);
	});

	// The route still renders on an outage — the bootstrap, or the localised unavailable
	// state — so hiding the link would make a transient fault look like a deletion.
	it("upstream outage: the link stays", async () => {
		fetchCmsPage.mockResolvedValue({ status: "error", reason: "timeout after 3000ms" });
		const { cmsRouteAvailable } = await subject();
		expect(await cmsRouteAvailable("sk-eur", "o-nas")).toBe(true);
	});

	// Published, allowed here, and carrying no body for this market. The provider
	// contract says that is not a valid navigation, sitemap or hreflang target — so the
	// link has to go, exactly as it would for an unpublish.
	it("content-not-ready: the link disappears, like an unpublish and unlike an outage", async () => {
		// A German request against a document whose only body block is Austrian: the page
		// is allowed, and the market filter leaves nothing behind.
		const notReady = { ...foundWithBody(), page: { ...foundWithBody().page, layout: [] } };
		fetchCmsPage.mockResolvedValue(notReady);
		const { cmsRouteAvailable } = await subject();
		expect(await cmsRouteAvailable("de-eur", "o-nas")).toBe(false);
	});

	it("a market the policy does not offer never reaches the CMS at all", async () => {
		marketHasRoute.mockReturnValue(false);
		const { cmsRouteAvailable } = await subject();
		expect(await cmsRouteAvailable("de-eur", "o-nas")).toBe(false);
		expect(fetchCmsPage, "the static gate must short-circuit").not.toHaveBeenCalled();
	});

	it("asks the CMS with this market's own locale and market code", async () => {
		fetchCmsPage.mockResolvedValue(foundWithBody());
		const { cmsRouteAvailable } = await subject();
		await cmsRouteAvailable("ca-cad", "o-nas");
		expect(fetchCmsPage).toHaveBeenCalledWith("o-nas", "en", "CA");
	});

	/**
	 * Why the CMS is read inside a `"use cache"` function (see `readCmsPublication`): the footer
	 * and the homepage's advice section ask this inline, outside any `<Suspense>`, and Next
	 * answers a plain `fetch` there only while it is not regenerating a shell on demand. After
	 * that — a shell older than its `expire`, or a tag expired by `/api/revalidate` — the question
	 * went to the network once more in the pass that decides the static shell, was cut off, and
	 * the page answered 500 (`NEXT_STATIC_GEN_BAILOUT`) to whoever asked first, on every page.
	 *
	 * Under vitest the directive does nothing, so the test holds the part it can see: the read
	 * declares a cache lifetime and the page's webhook tags BEFORE it reaches the CMS. Take the
	 * cached function away and `cacheLife` is never called.
	 */
	it("reads the CMS inside a cached function that carries the page's webhook tags", async () => {
		fetchCmsPage.mockResolvedValue(foundWithBody());
		const { cmsRouteAvailable } = await subject();
		await cmsRouteAvailable("sk-eur", "o-nas");

		expect(cacheLife).toHaveBeenCalledTimes(1);
		expect(cacheLife).toHaveBeenCalledWith(CMS_PAGE_CACHE_LIFE);
		expect(cacheTag).toHaveBeenCalledWith("cms:page:o-nas");
		expect(cacheTag).toHaveBeenCalledWith("cms:collection:pages");
		expect(
			cacheLife.mock.invocationCallOrder[0],
			"the lifetime is declared before the CMS is asked",
		).toBeLessThan(fetchCmsPage.mock.invocationCallOrder[0]!);
	});

	// An error thrown out of a `"use cache"` function fails the prerender that is waiting for it,
	// whether or not the caller catches it (`@/lib/cache-fault`). The footer asks this on every page,
	// so a CMS outage during a regeneration must be an ANSWER — "unknown, keep the link" — and one
	// that is forgotten again within seconds.
	it("an outage is answered, not thrown, and its entry is shortened to the fault lifetime", async () => {
		fetchCmsPage.mockResolvedValue({ status: "error", reason: "timeout after 3000ms" });
		const { cmsRouteAvailable } = await subject();

		await expect(cmsRouteAvailable("sk-eur", "o-nas")).resolves.toBe(true);

		expect(cacheLife).toHaveBeenLastCalledWith(FAULT_CACHE_LIFE);
		expect(
			cacheLife.mock.invocationCallOrder.at(-1),
			"the outage is only known after the CMS has been asked",
		).toBeGreaterThan(fetchCmsPage.mock.invocationCallOrder[0]!);
	});

	it.each([
		["published", foundWithBody()],
		["unpublished", { status: "not-found" }],
		["excluded from the market", { status: "market-mismatch", documentId: "x", markets: ["CZ"] }],
	])("an authoritative answer (%s) keeps the page's own lifetime", async (_name, outcome) => {
		fetchCmsPage.mockResolvedValue(outcome);
		const { cmsRouteAvailable } = await subject();
		await cmsRouteAvailable("sk-eur", "o-nas");
		expect(cacheLife).not.toHaveBeenCalledWith(FAULT_CACHE_LIFE);
		expect(cacheLife).toHaveBeenCalledTimes(1);
	});

	it("does not touch the cache for a market the policy does not offer", async () => {
		marketHasRoute.mockReturnValue(false);
		const { cmsRouteAvailable } = await subject();
		await cmsRouteAvailable("de-eur", "o-nas");
		expect(cacheLife).not.toHaveBeenCalled();
	});
});

describe("isCmsRoute", () => {
	it("is true for the CMS routes and false for the static legal ones", async () => {
		const { isCmsRoute } = await subject();
		expect(isCmsRoute("o-nas")).toBe(true);
		expect(isCmsRoute("poradna")).toBe(true);
		expect(isCmsRoute("kontakt")).toBe(false);
		expect(isCmsRoute("obchodne-podmienky")).toBe(false);
		expect(isCmsRoute("not-a-route")).toBe(false);
	});
});

/**
 * The shared navigation rule.
 *
 * The header and footer each had their own idea of which links a market may show, and
 * they disagreed: task A taught the footer to drop a route a market does not have,
 * while the header went on linking `/poradna` in all twelve markets, eleven of which
 * answer 404 — a dead link in the primary navigation of every page.
 *
 * The trap in fixing it is the category links. `/stresne-nosice` is a root catalogue
 * URL, not an entry in `route-policy`, so asking `marketHasRoute` about it answers
 * "no" — and a naive filter empties the entire menu.
 */
describe("visibleNavLinks", () => {
	const NAV = [
		{ key: "roofRacks", href: "/stresne-nosice" },
		{ key: "bikeCarriers", href: "/nosice-bicyklov" },
		{ key: "advice", href: "/poradna" },
	] as const;

	it("keeps every category link while the assortment is unknown — never the route policy's answer", async () => {
		marketHasRoute.mockReturnValue(false);
		const { visibleNavLinks } = await subject();
		const kept = (await visibleNavLinks("de-eur", NAV)).map((l) => l.href);
		expect(kept).toContain("/stresne-nosice");
		expect(kept).toContain("/nosice-bicyklov");
		expect(fetchCmsPage, "a category link must never trigger a CMS read").not.toHaveBeenCalled();
	});

	// 2026-09-25: every foreign channel sold only the roof-rack sets, and five more categories
	// were linked from every page of eleven markets to "page not found".
	it("drops a category this market does not offer, and keeps the ones it does", async () => {
		fetchCmsPage.mockResolvedValue(foundWithBody());
		getMarketAssortment.mockResolvedValue({ state: "known", categories: new Set(["stresne-nosice"]) });
		const { visibleNavLinks } = await subject();
		const kept = (await visibleNavLinks("de-eur", NAV)).map((l) => l.href);
		expect(kept).toContain("/stresne-nosice");
		expect(kept).not.toContain("/nosice-bicyklov");
	});

	it("a remembered assortment decides the same way as a fresh one", async () => {
		fetchCmsPage.mockResolvedValue(foundWithBody());
		getMarketAssortment.mockResolvedValue({ state: "remembered", categories: new Set(["stresne-nosice"]) });
		const { visibleNavLinks } = await subject();
		expect((await visibleNavLinks("de-eur", NAV)).map((l) => l.href)).not.toContain("/nosice-bicyklov");
	});

	it("asks for the assortment once per call, and not at all without a category link", async () => {
		fetchCmsPage.mockResolvedValue(foundWithBody());
		const { visibleNavLinks } = await subject();
		await visibleNavLinks("de-eur", NAV);
		expect(getMarketAssortment).toHaveBeenCalledTimes(1);
		getMarketAssortment.mockClear();
		await visibleNavLinks("de-eur", [{ key: "contact", href: "/kontakt" }]);
		expect(getMarketAssortment).not.toHaveBeenCalled();
	});

	it("drops the brand index where the market sells no maker, keeps it on a fault", async () => {
		const BRANDS = [{ key: "brands", href: "/znacky" }];
		const { visibleNavLinks } = await subject();
		expect(await visibleNavLinks("de-eur", BRANDS)).toHaveLength(1);
		// These menus are in the shell of every page: a market still being counted must not hold it.
		expect(stockedBrandSlugs).toHaveBeenCalledWith("de-eur", { waitBriefly: true });
		stockedBrandSlugs.mockResolvedValue(new Set());
		expect(await visibleNavLinks("de-eur", BRANDS)).toHaveLength(0);
		stockedBrandSlugs.mockRejectedValue(new Error("timeout"));
		expect(await visibleNavLinks("de-eur", BRANDS)).toHaveLength(1);
	});

	it("drops a CMS route the market does not have", async () => {
		marketHasRoute.mockImplementation((_m: string, segment: string) => segment !== "poradna");
		const { visibleNavLinks } = await subject();
		expect((await visibleNavLinks("de-eur", NAV)).map((l) => l.href)).not.toContain("/poradna");
	});

	it("keeps a CMS route the market has and the CMS has published", async () => {
		marketHasRoute.mockReturnValue(true);
		fetchCmsPage.mockResolvedValue(foundWithBody());
		const { visibleNavLinks } = await subject();
		expect((await visibleNavLinks("sk-eur", NAV)).map((l) => l.href)).toContain("/poradna");
	});

	it("drops a CMS route whose document has been unpublished", async () => {
		marketHasRoute.mockReturnValue(true);
		fetchCmsPage.mockResolvedValue({ status: "not-found" });
		const { visibleNavLinks } = await subject();
		expect((await visibleNavLinks("sk-eur", NAV)).map((l) => l.href)).not.toContain("/poradna");
	});

	// The gate matters most for STATIC routes. For a CMS route `cmsRouteAvailable`
	// checks the market again itself, so dropping the gate here changes nothing —
	// which is exactly why a falsification run that only exercised `/poradna` stayed
	// green while the gate was removed. This is the case that actually holds it.
	it("drops a static route the market does not have", async () => {
		marketHasRoute.mockReturnValue(false);
		const { visibleNavLinks } = await subject();
		const kept = await visibleNavLinks("de-eur", [
			{ key: "aboutUs", href: "/o-nas" },
			{ key: "contact", href: "/kontakt" },
		]);
		expect(kept).toHaveLength(0);
		expect(fetchCmsPage, "the market gate must short-circuit before the CMS").not.toHaveBeenCalled();
	});

	it("keeps a static route the market has, without asking the CMS", async () => {
		marketHasRoute.mockReturnValue(true);
		const { visibleNavLinks } = await subject();
		const kept = await visibleNavLinks("de-eur", [{ key: "contact", href: "/kontakt" }]);
		expect(kept).toHaveLength(1);
		expect(fetchCmsPage).not.toHaveBeenCalled();
	});
});

/**
 * hreflang for a CMS route.
 *
 * `buildLanguageAlternates` derives alternates from `route-policy` alone, which
 * answers "does this market support the route" and not "does it serve one". A market
 * that supports `/o-nas` with nothing published would have been annotated as the
 * translation of a page that 404s — and a non-reciprocal entry gets the whole cluster
 * discarded, not just the bad one.
 */
describe("cmsLanguageAlternates", () => {
	async function alternatesFor(
		live: string,
		routeMarkets: readonly string[],
		publishedIn: readonly string[],
	) {
		vi.resetModules();
		vi.stubEnv("MAKY_LIVE_MARKETS", live);
		marketHasRoute.mockImplementation((market: string) => routeMarkets.includes(market));
		fetchCmsPage.mockImplementation(async (_slug: string, _locale: string, market: string) =>
			publishedIn.includes(market.toLowerCase()) ? foundWithBody() : { status: "not-found" },
		);
		const { cmsLanguageAlternates } = await subject();
		return cmsLanguageAlternates("o-nas");
	}

	afterEach(() => vi.unstubAllEnvs());

	it("says nothing while only one market serves the page", async () => {
		expect(await alternatesFor("sk,cz,de", ["sk"], ["sk"])).toBeUndefined();
	});

	it("annotates the markets that actually serve it", async () => {
		const languages = await alternatesFor("sk,cz,de", ["sk", "cz", "de"], ["sk", "cz", "de"]);
		expect(Object.keys(languages ?? {}).sort()).toEqual(["cs-CZ", "de-DE", "sk-SK", "x-default"]);
	});

	it("leaves out a market that supports the route but has published nothing", async () => {
		// `de` is live and supports the route; Payload holds no German document.
		const languages = await alternatesFor("sk,cz,de", ["sk", "cz", "de"], ["sk", "cz"]);
		expect(Object.keys(languages ?? {}).sort()).toEqual(["cs-CZ", "sk-SK", "x-default"]);
	});

	it("never asks about a market the route policy excludes", async () => {
		await alternatesFor("sk,cz,de", ["sk"], ["sk"]);
		const asked = fetchCmsPage.mock.calls.map((c: unknown[]) => c[2]);
		expect(asked).toEqual(["SK"]);
	});
});
