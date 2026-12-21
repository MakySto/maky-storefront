import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	UNCOVERED_MARKET,
	mockUncoveredMarket,
	restoreChannelMap,
} from "./lib/legal/uncovered-market.testkit";
import { CHANNEL_MAP, cartSegment, marketHref } from "./lib/channel-map";
import { catalogLanguageForMarket } from "./lib/catalog-content/language";
import { canonicalCatalogPath } from "./lib/catalog-content/category-aliases";
import { CATALOG_REDIRECTS } from "./lib/catalog-content/redirects";
import { CATEGORY_SLUGS, LIVE_CATEGORY_SLUGS_KEY } from "./config/categories";
import { categoryRouteTable } from "./config/category-routes";
import { liveCategoriesStats, resetLiveCategoriesForTests } from "./lib/live-categories";
import { installFakeSaleor } from "./lib/live-categories.testkit";
import { proxy } from "./proxy";

/**
 * `[channel]` used to accept any string, so /pilcicke-nohavice-…, /wishlist,
 * /admin and /products all rendered the storefront with 200 + index,follow — and
 * the rendered page then emitted category links under the same bogus prefix.
 * Google indexed the output. These tests pin the gate shut.
 */

const req = (path: string) => new NextRequest(new URL(`https://maky.store${path}`));

const statusOf = async (path: string) => (await proxy(req(path))).status;

const CART_ROUTES = {
	sk: "kosik",
	cz: "kosik",
	de: "warenkorb",
	at: "warenkorb",
	pl: "koszyk",
	hu: "kosar",
	it: "carrello",
	fr: "panier",
	es: "carrito",
	ro: "cos",
	us: "cart",
	ca: "cart",
} as const;

describe("localised cart routes", () => {
	it("builds canonical public cart links without touching partial segments", () => {
		for (const [market, segment] of Object.entries(CART_ROUTES)) {
			expect(cartSegment(CHANNEL_MAP[market]!.saleorSlug)).toBe(segment);
			expect(marketHref(CHANNEL_MAP[market]!.saleorSlug, "/cart")).toBe(`/${market}/${segment}`);
		}
		expect(marketHref("sk-eur", "/cart.rsc?__flight__=1")).toBe("/sk/kosik.rsc?__flight__=1");
		expect(marketHref("sk-eur", "/cart.json#fragment")).toBe("/sk/kosik.json#fragment");
		expect(marketHref("sk-eur", "/cart-box")).toBe("/sk/cart-box");
	});

	for (const [market, segment] of Object.entries(CART_ROUTES)) {
		it(`serves /${market}/${segment} and canonicalises legacy forms`, async () => {
			const channel = CHANNEL_MAP[market]!.saleorSlug;
			const canonical = await proxy(req(`/${market}/${segment}`));
			expect(canonical.status).not.toBeGreaterThanOrEqual(300);
			expect(canonical.headers.get("x-middleware-rewrite")).toContain(`/${channel}/cart`);
			expect(canonical.headers.get("x-channel")).toBe(channel);

			const raw = await proxy(req(`/${channel}/cart`));
			expect(raw.status).toBe(301);
			expect(raw.headers.get("location")).toContain(`/${market}/${segment}`);

			if (segment !== "cart") {
				const legacy = await proxy(req(`/${market}/cart?coupon=SAVE`));
				expect(legacy.status).toBe(308);
				expect(legacy.headers.get("location")).toContain(`/${market}/${segment}?coupon=SAVE`);
			}
		});
	}

	it("preserves Next's RSC suffix on the canonical rewrite", async () => {
		const res = await proxy(req("/sk/kosik.rsc"));
		expect(res.headers.get("x-middleware-rewrite")).toContain("/sk-eur/cart.rsc");
	});
});

describe("invalid first segment", () => {
	const junk = [
		"/pilcicke-nohavice-engelbert-strauss-kwf-profi",
		"/pilcicke-nohavice-engelbert-strauss-kwf-profi/categories/tazne-zariadenia",
		"/wishlist/categories/autochladnicky",
		"/admin/categories/stresne-nosice",
		"/admin/pages/privacy",
		"/products/signup",
		"/gb/login",
		"/neexistujuci-kanal",
		"/neexistujuci-kanal/categories/neexistujuca-kategoria",
	];

	for (const path of junk) {
		it(`404s ${path}`, async () => {
			expect(await statusOf(path)).toBe(404);
		});
	}

	it("marks the 404 noindex for good measure", async () => {
		expect((await proxy(req("/admin/categories/stresne-nosice"))).headers.get("x-robots-tag")).toBe(
			"noindex",
		);
	});

	it("does not redirect junk anywhere — no generic /:invalid/categories/:slug rescue", async () => {
		const res = await proxy(req("/wishlist/categories/autochladnicky"));
		expect(res.headers.get("location")).toBeNull();
	});
});

describe("legitimate traffic still passes", () => {
	it("rewrites a valid market instead of 404ing it", async () => {
		const res = await proxy(req("/sk/tazne-zariadenia"));
		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-market")).toBe("sk");
	});

	it("keeps every configured market working", async () => {
		for (const market of ["sk", "cz", "de", "at", "pl", "hu", "it", "fr", "es", "ro", "us", "ca"]) {
			expect(await statusOf(`/${market}`), market).not.toBe(404);
		}
	});

	it("leaves the market-less checkout routes alone", async () => {
		expect(await statusOf("/checkout")).not.toBe(404);
		expect(await statusOf("/checkout/complete")).not.toBe(404);
	});

	it("does not touch reserved infrastructure prefixes", async () => {
		for (const path of ["/api/revalidate", "/_next/whatever", "/.well-known/acme-challenge/token"]) {
			expect(await statusOf(path), path).not.toBe(404);
		}
	});

	it("passes static assets and root metadata routes straight through", async () => {
		// These used to be safe because the matcher skipped every dotted path. It
		// no longer does, so they have to survive the gate on their own.
		for (const path of [
			"/logo.svg",
			"/logo-dark.svg",
			"/logo-deer.webp",
			"/favicon-32x32.png",
			"/site.webmanifest",
			"/llms.txt",
			"/robots.txt",
			"/sitemap.xml",
			"/icon.png",
			"/apple-icon.png",
			"/opengraph-image.png",
			"/twitter-image.png",
			"/favicon.ico",
		]) {
			const res = await proxy(req(path));
			expect(res.status, path).not.toBe(404);
			expect(res.headers.get("location"), path).toBeNull();
			expect(res.headers.get("x-middleware-rewrite"), path).toBeNull();
		}
	});
});

/**
 * The matcher used to exclude `.*\..*` — every path containing a dot anywhere —
 * so none of these ever reached the gate. They answered HTTP 200 with
 * `index, follow` and a self-canonical, and the rendered page emitted twelve more
 * crawlable links under the bogus prefix. Verified live on production
 * 2026-08-06 before the fix. On a domain migrated off WooCommerce this pointed
 * straight at the legacy /*.php inventory.
 */
describe("dotted first segment", () => {
	const junk = [
		"/does.not.exist",
		"/does.not.exist/categories/stresne-boxy",
		"/admin.php",
		"/wp-login.php",
		"/index.php",
		"/wp-content/uploads/2023/01/foo.jpg",
		"/sitemap_index.xml",
		"/wp-sitemap.xml",
	];

	for (const path of junk) {
		it(`404s ${path}`, async () => {
			expect(await statusOf(path)).toBe(404);
		});
	}

	it("marks them noindex", async () => {
		expect((await proxy(req("/admin.php"))).headers.get("x-robots-tag")).toBe("noindex");
	});

	it("still rewrites a dotted slug UNDER a valid market instead of 404ing it", async () => {
		// A dot below the market prefix is a product slug, not a bogus market. It
		// used to bypass the proxy entirely, so `[channel]` received "sk" instead
		// of "sk-eur" and the Saleor lookup missed for the wrong reason.
		const res = await proxy(req("/sk/some.dotted-slug"));
		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-channel")).toBe("sk-eur");
	});

	it("keeps client-side navigation working — RSC suffixes are not junk", async () => {
		for (const path of ["/sk/stresne-boxy.rsc", "/sk/stresny-box.rsc"]) {
			const res = await proxy(req(path));
			expect(res.status, path).not.toBe(404);
			expect(res.headers.get("x-channel"), path).toBe("sk-eur");
		}
	});

	it("still 301s a raw Saleor slug to its friendly market", async () => {
		const res = await proxy(req("/sk-eur/stresne-boxy"));
		expect(res.status).toBe(301);
		expect(res.headers.get("location")).toContain("/sk/stresne-boxy");
	});

	it("308s a retired category URL to the root", async () => {
		const res = await proxy(req("/sk/categories/stresne-boxy"));
		expect(res.status).toBe(308);
		expect(res.headers.get("location")).toContain("/sk/stresne-boxy");
	});

	it("308s the retired /categories/ URL of EVERY category Saleor holds, not only the catalogue's", async () => {
		// Owner, 2026-10-06: `/sk/categories/nosice-bicyklov-na-tazne-zariadenie` is
		// `/sk/nosice-bicyklov-na-tazne-zariadenie`. The root namespace is resolved from the set of
		// all categories — the build's 30 (`CATEGORY_SLUGS`) and what the live list loads from Saleor
		// on top — so each of them has a root to land on.
		for (const slug of CATEGORY_SLUGS) {
			const res = await proxy(req(`/sk/categories/${slug}`));
			expect(res.status, slug).toBe(308);
			expect(new URL(res.headers.get("location")!).pathname, slug).toBe(`/sk/${slug}`);
		}
	});

	it("keeps the query string when it redirects a retired category URL", async () => {
		const res = await proxy(req("/sk/categories/nosice-bicyklov-na-tazne-zariadenie?sort=price&page=2"));
		expect(res.status).toBe(308);
		const target = new URL(res.headers.get("location")!);
		expect(target.pathname).toBe("/sk/nosice-bicyklov-na-tazne-zariadenie");
		expect(target.search).toBe("?sort=price&page=2");
	});

	it("carries the root URL of a non-catalogue category onto its route file", async () => {
		const res = await proxy(req("/sk/nosice-bicyklov-na-tazne-zariadenie"));
		expect(res.status).not.toBe(404);
		expect(res.headers.get("location")).toBeNull();
		expect(res.headers.get("x-middleware-rewrite")).toContain(
			"/sk-eur/categories/nosice-bicyklov-na-tazne-zariadenie",
		);
	});

	it("leaves a category nobody has learned on its /categories/ URL", async () => {
		// Created in Saleor after src/config/categories.ts was last written, and not (yet) loaded by
		// the live category list. The root namespace is resolved from what is known with no upstream
		// call, so the slug would soft-404 at the root. Redirecting it would turn a working listing
		// into a 404 — so it keeps the URL it has until the live list knows it.
		const res = await proxy(req("/sk/categories/a-category-nobody-has-learned"));
		expect(res.status).not.toBe(308);
		expect(res.headers.get("location")).toBeNull();
		expect(res.headers.get("x-channel")).toBe("sk-eur");
		expect(res.headers.get("x-middleware-rewrite")).toContain(
			"/sk-eur/categories/a-category-nobody-has-learned",
		);
	});

	it("does not take a product for a category: only a slug in the set is routed to the category page", async () => {
		const res = await proxy(req("/sk/nosice-bicyklov-na-tazne-zariadenie-thule-xt-3"));
		expect(res.headers.get("x-middleware-rewrite")).toContain(
			"/sk-eur/nosice-bicyklov-na-tazne-zariadenie-thule-xt-3",
		);
		expect(res.headers.get("x-middleware-rewrite")).not.toContain("/categories/");
	});

	it("routes the vehicle pages and any path below a category slug to the category route", async () => {
		// `/sk/stresne-nosice/mazda/cx-60/kh` is the vehicle page; a category with no vehicle tree
		// answers not-found from the same catch-all, exactly as it did under /categories/.
		for (const path of ["/sk/stresne-nosice/mazda/cx-60/kh", "/sk/nosice-lyzi/neexistuje/vozidlo"]) {
			const res = await proxy(req(path));
			expect(res.headers.get("location"), path).toBeNull();
			expect(res.headers.get("x-middleware-rewrite"), path).toContain(`/sk-eur/categories${path.slice(3)}`);
		}
	});

	it("carries a root category onto its route file, keeping the public URL", async () => {
		const res = await proxy(req("/sk/stresne-boxy"));
		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-channel")).toBe("sk-eur");
		expect(res.headers.get("x-middleware-rewrite")).toContain("/sk-eur/categories/stresne-boxy");
	});

	it("carries the RSC suffix into the category rewrite", async () => {
		// The decision is made on the normalized path, the rewrite keeps the raw one.
		// Match the raw segment against the catalogue and "stresne-boxy.rsc" is not a
		// category, so every in-app navigation into a category would fall through to
		// the product route while the first full-page load looked perfect.
		const res = await proxy(req("/sk/stresne-boxy.rsc"));
		expect(res.headers.get("x-middleware-rewrite")).toContain("/sk-eur/categories/stresne-boxy.rsc");
	});

	it("does not claim a root slug that is not a category", async () => {
		const res = await proxy(req("/sk/stresny-box-thule-motion-3"));
		expect(res.headers.get("x-middleware-rewrite")).toContain("/sk-eur/stresny-box-thule-motion-3");
		expect(res.headers.get("x-middleware-rewrite")).not.toContain("/categories/");
	});

	it("still 308s a retired product URL", async () => {
		const res = await proxy(req("/sk/products/stresny-box-thule-motion-3-l-titan-glossy-639701"));
		expect(res.status).toBe(308);
	});

	it("still redirects the bare root to a market", async () => {
		expect((await proxy(req("/"))).status).toBe(307);
	});
});

/**
 * Owner, 2026-10-06: a category created in Saleor gets its root URL with no edit and no deploy.
 *
 * The set the proxy tells a category from a product with is the build's floor plus what
 * `lib/live-categories.ts` has loaded from Saleor. These pin what the PROXY does with it —
 * the live list's own rules (what it refuses, how it backs off) are tested next to it — against
 * the same fake Saleor, so the wire is real and the decision is the proxy's.
 */
describe("a category created in Saleor after this build", () => {
	const NEW = "a-category-created-today";

	const settled = () =>
		vi.waitFor(() => expect(liveCategoriesStats().inFlight).toBe(false), { timeout: 2_000 });
	const rewriteOf = async (path: string) => (await proxy(req(path))).headers.get("x-middleware-rewrite");

	beforeEach(() => {
		// The live list says what it learns and refuses; these tests read its state, not its log.
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "warn").mockImplementation(() => {});
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		resetLiveCategoriesForTests();
	});

	it("is answered from what is known, starts the refresh that learns it, and is a category afterwards", async () => {
		const { world, fetchMock } = installFakeSaleor({ delayMs: 20 });
		world.categories.push(NEW);

		// The request that notices the set is stale starts the load and does NOT wait for it.
		const first = await rewriteOf(`/sk/${NEW}`);
		expect(first).toContain(`/sk-eur/${NEW}`);
		expect(first).not.toContain("/categories/");
		expect(fetchMock).toHaveBeenCalledTimes(1);

		await settled();

		const after = await proxy(req(`/sk/${NEW}`));
		expect(after.status).not.toBe(404);
		expect(after.headers.get("location")).toBeNull();
		expect(after.headers.get("x-channel")).toBe("sk-eur");
		expect(after.headers.get("x-middleware-rewrite")).toContain(`/sk-eur/categories/${NEW}`);
		expect(world.listCalls, "a set that is a few milliseconds old is not read again").toBe(1);
	});

	it("308s its /categories/ URL to the root once it is known, and keeps it working until then", async () => {
		const { world } = installFakeSaleor({ delayMs: 20 });
		world.categories.push(NEW);

		const before = await proxy(req(`/sk/categories/${NEW}`));
		expect(before.status).not.toBe(308);
		expect(before.headers.get("x-middleware-rewrite")).toContain(`/sk-eur/categories/${NEW}`);

		await settled();

		const after = await proxy(req(`/sk/categories/${NEW}?sort=price`));
		expect(after.status).toBe(308);
		const target = new URL(after.headers.get("location")!);
		expect(target.pathname).toBe(`/sk/${NEW}`);
		expect(target.search).toBe("?sort=price");
	});

	it("carries its vehicle pages, its RSC navigation and a foreign market's root onto the category route", async () => {
		const { world } = installFakeSaleor({ delayMs: 5 });
		world.categories.push(NEW);
		await proxy(req(`/sk/${NEW}`));
		await settled();

		expect(await rewriteOf(`/sk/${NEW}/mazda/cx-60/kh`)).toContain(
			`/sk-eur/categories/${NEW}/mazda/cx-60/kh`,
		);
		expect(await rewriteOf(`/sk/${NEW}.rsc`)).toContain(`/sk-eur/categories/${NEW}.rsc`);
		expect(await rewriteOf(`/cz/${NEW}`)).toContain(`/cz-czk/categories/${NEW}`);

		const czLegacy = await proxy(req(`/cz/categories/${NEW}`));
		expect(czLegacy.status).toBe(308);
		expect(new URL(czLegacy.headers.get("location")!).pathname).toBe(`/cz/${NEW}`);
	});

	it("is not taken for a category when it is named like a real route, so /sk/products stays the product listing", async () => {
		const { world } = installFakeSaleor({ delayMs: 5 });
		world.categories.push("products");
		await proxy(req("/sk"));
		await settled();

		expect(liveCategoriesStats().refused).toHaveProperty("products");
		expect(await rewriteOf("/sk/products")).not.toContain("/categories/");
		// ...and the URL it does have is not turned into a redirect to a root that is somebody else's.
		expect((await proxy(req("/sk/categories/products"))).status).not.toBe(308);
	});

	it("does not take over a slug a product holds: the product keeps its URL, the category keeps /categories/", async () => {
		const { world } = installFakeSaleor({ delayMs: 5 });
		world.categories.push("clash");
		world.products.clash = ["pl-pln"];
		await proxy(req("/sk"));
		await settled();

		expect(liveCategoriesStats().refused.clash).toContain("pl-pln");
		expect(await rewriteOf("/sk/clash")).toContain("/sk-eur/clash");
		expect(await rewriteOf("/sk/clash")).not.toContain("/categories/");
		const legacy = await proxy(req("/sk/categories/clash"));
		expect(legacy.status).not.toBe(308);
		expect(legacy.headers.get("x-middleware-rewrite")).toContain("/sk-eur/categories/clash");
	});

	it("leaves every category the build names exactly as it was while Saleor is down", async () => {
		installFakeSaleor({ down: true });

		for (const slug of ["stresne-boxy", "stresne-nosice", "nosice-bicyklov-na-tazne-zariadenie"]) {
			expect(await rewriteOf(`/sk/${slug}`), slug).toContain(`/sk-eur/categories/${slug}`);
			const legacy = await proxy(req(`/sk/categories/${slug}`));
			expect(legacy.status, slug).toBe(308);
			expect(new URL(legacy.headers.get("location")!).pathname, slug).toBe(`/sk/${slug}`);
		}
		await settled();
		expect(liveCategoriesStats().loaded).toBe(false);
	});

	it("never waits for Saleor, even one that never answers", async () => {
		vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
		vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", "https://saleor.test/graphql/");

		const res = await proxy(req("/sk/stresne-boxy"));

		expect(res.headers.get("x-middleware-rewrite")).toContain("/sk-eur/categories/stresne-boxy");
		expect(liveCategoriesStats().inFlight).toBe(true);
	});
});

/**
 * The seven Slovak legal pages and the two CMS pages exist only for `sk` — each
 * calls notFound() for another channel — but `export const metadata` on them has
 * no such branch, so /de/kontakt answered HTTP 200 with a fully indexable Slovak
 * <head> over a 404-ed body.
 */
// The two cases below mock `@/lib/channel-map` and re-import the proxy; without this the
// mocked module graph leaks into every later file in the run.
afterEach(() => restoreChannelMap());

// The proxy starts a live-categories refresh on every market URL. With no Saleor endpoint that is
// a no-op, so no test in this file reaches for a real Saleor because the shell it runs in happens to
// have one set; the tests of categories created in Saleor install a fake one.
beforeEach(() => {
	vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", "");
});
afterEach(() => {
	vi.unstubAllEnvs();
	resetLiveCategoriesForTests();
});

describe("a route that exists, but not in this market", () => {
	/** Static legal copy, approved in Slovak, Czech and German (DE + AT). */
	const LEGAL_PAGES = [
		"kontakt",
		"obchodne-podmienky",
		"odstupenie-od-zmluvy",
		"reklamacie-a-vratenie",
		"ochrana-osobnych-udajov",
		"cookies",
		"doprava-a-platba",
	];

	/** CMS-backed; `cmsPageRoute` still hard-gates on the Slovak market. */
	const CMS_PAGES = ["o-nas", "poradna"];

	const SK_ONLY = [...LEGAL_PAGES, ...CMS_PAGES];

	it("404s these pages in a market with no approved copy", async () => {
		// This fixture used to borrow a real untranslated market — es/ro, before that it/fr,
		// pl, de — and `us`/`ca` were the last pair left. It now synthesises one instead, so
		// it tests the mechanism rather than whichever language is late this month. See
		// `lib/legal/uncovered-market.testkit.ts`.
		//
		// The proxy has to be re-imported under the mock: the gate reads `FRIENDLY_SLUGS`,
		// which `channel-map.ts` derives at load time, and the `proxy` imported at the top
		// of this file closed over the real one.
		mockUncoveredMarket();
		const { proxy: freshProxy } = await import("./proxy");
		const freshStatus = async (path: string) =>
			(await freshProxy(new NextRequest(new URL(`https://maky.store${path}`)))).status;

		// The gate only fires for a market the proxy recognises. Without this the test
		// would still pass — through the invalid-first-segment gate, which is a different
		// rule tested elsewhere — while proving nothing about an uncovered market.
		expect(await freshStatus(`/${UNCOVERED_MARKET}`), "synthetic market must be routable").not.toBe(404);

		for (const segment of SK_ONLY) {
			expect(await freshStatus(`/${UNCOVERED_MARKET}/${segment}`), `/${UNCOVERED_MARKET}/${segment}`).toBe(
				404,
			);
		}
	});

	it("serves the legal pages in all twelve real markets", async () => {
		// The positive half. Every market in `CHANNEL_MAP` now has approved copy, so a
		// regression that 404s everything would show up here rather than hiding behind the
		// synthetic case above.
		for (const market of Object.keys(CHANNEL_MAP)) {
			for (const segment of LEGAL_PAGES) {
				expect(await statusOf(`/${market}/${segment}`), `/${market}/${segment}`).not.toBe(404);
			}
		}
	});

	it("serves the legal pages on every market with approved copy, but not the CMS ones", async () => {
		// Copy is approved for cz, de, at, pl, hu, it, fr, es and ro, so the proxy must let these
		// through — the gate and `legalLocaleFor` are two halves of one decision and used
		// to be able to disagree. The CMS pages stay sk-only until Payload holds a
		// translated document, which is a separate decision from the legal copy landing;
		// that is why /es/o-nas and /ro/o-nas are expected to 404 here even though the
		// seven static pages do not.
		for (const market of ["cz", "de", "at", "pl", "hu", "it", "fr", "es", "ro"]) {
			for (const segment of LEGAL_PAGES) {
				expect(await statusOf(`/${market}/${segment}`), `/${market}/${segment}`).not.toBe(404);
			}
			for (const segment of CMS_PAGES) {
				expect(await statusOf(`/${market}/${segment}`), `/${market}/${segment}`).toBe(404);
			}
		}
	});

	it("marks them noindex", async () => {
		// It has to be a market with no copy for this to test anything. A market that HAS
		// copy is a real page and would carry the preview market's "noindex, nofollow"
		// instead — a different header set by a different rule, which would make this pass
		// while checking something else. That distinction is asserted below, not assumed.
		mockUncoveredMarket();
		const { proxy: freshProxy } = await import("./proxy");
		const headerFor = async (path: string) =>
			(await freshProxy(new NextRequest(new URL(`https://maky.store${path}`)))).headers.get("x-robots-tag");

		expect(await headerFor(`/${UNCOVERED_MARKET}/kontakt`)).toBe("noindex");
		// The covered market's page is the other rule, and it is a different string.
		// Under the market's own word since 2026-11-27; `/us/kontakt` is a redirect to it and carries no header.
		expect(await headerFor("/us/contact")).toBe("noindex, nofollow");
	});

	it("leaves them alone on sk", async () => {
		for (const segment of SK_ONLY) {
			const res = await proxy(req(`/sk/${segment}`));
			expect(res.status, `/sk/${segment}`).not.toBe(404);
			expect(res.headers.get("x-channel"), `/sk/${segment}`).toBe("sk-eur");
		}
	});

	it("does not touch routes that exist everywhere", async () => {
		for (const segment of ["products", "stresne-boxy", "cart", "search"]) {
			expect(await statusOf(`/de/${segment}`), `/de/${segment}`).not.toBe(404);
		}
	});

	it("does not mistake a product slug for a missing route", async () => {
		// A slug that is not a declared route belongs to the existence gate, which
		// is not enabled yet — it must pass through, not 404 on a static guess.
		const res = await proxy(req("/de/stresny-box-thule-motion-3"));
		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-channel")).toBe("de-eur");
	});
});

/**
 * The `noindex` for a market that is not live lives here rather than in
 * generateMetadata, because metadata is baked into the prerendered shell under
 * cacheComponents and therefore cannot follow an env var. Measured 2026-08-06 on
 * a production build: with MAKY_LIVE_MARKETS="sk,cz" the sitemap picked cz up on
 * the next request while /cz kept serving the noindex from build time.
 */
describe("preview markets are not indexable", () => {
	const ENV = "MAKY_LIVE_MARKETS";
	afterEach(() => delete process.env[ENV]);

	const robotsFor = async (path: string) => (await proxy(req(path))).headers.get("x-robots-tag");

	it("does not mark the live market", async () => {
		expect(await robotsFor("/sk")).toBeNull();
		expect(await robotsFor("/sk/stresne-boxy")).toBeNull();
	});

	it("marks every other market, on every route under it", async () => {
		for (const market of ["cz", "de", "at", "pl", "hu", "it", "fr", "es", "ro", "us", "ca"]) {
			for (const path of ["", "/products", "/stresne-boxy", "/some-product"]) {
				expect(await robotsFor(`/${market}${path}`), `/${market}${path}`).toBe("noindex, nofollow");
			}
		}
	});

	it("follows the env override without a rebuild", async () => {
		process.env[ENV] = "sk,cz";
		expect(await robotsFor("/cz")).toBeNull();
		expect(await robotsFor("/de")).toBe("noindex, nofollow");
	});

	it("keeps the channel rewrite intact for a preview market", async () => {
		// Preview means "not indexable", not "broken". The market has to work.
		const res = await proxy(req("/de/stresne-boxy"));
		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-channel")).toBe("de-eur");
		expect(res.headers.get("x-market")).toBe("de");
	});
});

/**
 * A preview market is a direct-access QA surface, not a destination we send
 * people to. Without this, a visitor from Germany opening https://maky.store/
 * would land in an unfinished storefront the moment that channel exists in
 * Saleor — no catalogue, no translated legal pages, no working payment.
 */
describe("root detection only ever chooses a live market", () => {
	const ENV = "MAKY_LIVE_MARKETS";
	afterEach(() => delete process.env[ENV]);

	const rootWith = async (headers: Record<string, string>, cookie?: string) => {
		const r = new NextRequest(new URL("https://maky.store/"), { headers: new Headers(headers) });
		if (cookie) r.cookies.set("maky-market", cookie);
		return proxy(r);
	};
	const target = (res: Response) => new URL(res.headers.get("location") ?? "https://x/").pathname;

	it("ignores a geo header pointing at a preview market", async () => {
		expect(target(await rootWith({ "CF-IPCountry": "DE" }))).toBe("/sk");
		expect(target(await rootWith({ "CF-IPCountry": "FR" }))).toBe("/sk");
	});

	it("ignores an Accept-Language pointing at a preview market", async () => {
		expect(target(await rootWith({ "Accept-Language": "de-DE,de;q=0.9" }))).toBe("/sk");
		expect(target(await rootWith({ "Accept-Language": "cs-CZ,cs;q=0.9" }))).toBe("/sk");
	});

	it("ignores a cookie pointing at a preview market", async () => {
		// One QA visit to /de must not pin that browser to it.
		expect(target(await rootWith({}, "de"))).toBe("/sk");
	});

	it("honours all three once the market is live", async () => {
		process.env[ENV] = "sk,de";
		expect(target(await rootWith({ "CF-IPCountry": "DE" }))).toBe("/de");
		expect(target(await rootWith({ "Accept-Language": "de-DE,de;q=0.9" }))).toBe("/de");
		expect(target(await rootWith({}, "de"))).toBe("/de");
	});

	it.each(["XX", "T1", "EU", "AP", "", "constructor", "toString"])(
		"treats CF-IPCountry %j as no answer rather than a market",
		async (country) => {
			// Cloudflare does not only send ISO country codes. `XX` is "unknown", `T1` is Tor —
			// and Onion Routing is on for this zone, so T1 is a value this site will really be
			// sent. `EU`/`AP` are its regional codes. The last two are there because the lookup
			// is a plain object literal: `COUNTRY_TO_MARKET["constructor"]` returns a function,
			// which is truthy, so "not in the map" is not the same as "falsy" and the market
			// check is what actually has to catch it.
			process.env[ENV] = "sk,de,us";
			expect(target(await rootWith({ "CF-IPCountry": country }))).toBe("/sk");
		},
	);

	it("falls through to Accept-Language when the geo header says unknown", async () => {
		// The order matters: an unknown country must not shadow a language we can act on.
		process.env[ENV] = "sk,de";
		expect(target(await rootWith({ "CF-IPCountry": "XX", "Accept-Language": "de-DE,de;q=0.9" }))).toBe("/de");
	});

	it("still prefers the live market a visitor actually chose", async () => {
		process.env[ENV] = "sk,cz";
		expect(target(await rootWith({ "CF-IPCountry": "DE" }, "cz"))).toBe("/cz");
	});

	it("does not persist a preview market as a year-long cookie", async () => {
		// It is read outside the proxy too — the checkout locale fallback uses it.
		const preview = await proxy(req("/de/stresne-boxy"));
		expect(preview.cookies.get("maky-market")).toBeUndefined();

		const live = await proxy(req("/sk/stresne-boxy"));
		expect(live.cookies.get("maky-market")?.value).toBe("sk");
	});
});

/**
 * CFM retires a vehicle page when its car turns out to be a different car. The page stays in
 * the content export — published, with text, possibly indexed — while nothing renders it, so
 * the proxy answers it with a 301. The table is data (`lib/catalog-content/redirects.json`);
 * these walk all of it, in every market, so a release that re-targets pages changes none of
 * them.
 */
describe("retired vehicle pages", () => {
	const targetOf = (res: Response) => {
		const location = res.headers.get("location");
		return location ? new URL(location) : null;
	};

	const entries = Object.keys(CHANNEL_MAP).flatMap((market) =>
		Object.entries(CATALOG_REDIRECTS.exact[catalogLanguageForMarket(market) ?? ""] ?? {}).map(
			([from, to]) => ({ market, from, to }),
		),
	);

	it("301s every retired path straight to its replacement, in every market reading its language", async () => {
		expect(entries.length).toBeGreaterThan(0);
		for (const { market, from, to } of entries) {
			const res = await proxy(req(`/${market}${from}`));
			expect(res.status, `/${market}${from}`).toBe(301);
			// The replacement in the market's spelling: the table writes BH and A1 under the Slovak root abroad,
			// as the artifacts publish them, and the market's root is where they answer.
			expect(targetOf(res)?.pathname, `/${market}${from}`).toBe(
				`/${market}${canonicalCatalogPath(market, to)}`,
			);
		}
	});

	it("sends a retired page abroad to the replacement under the market's root, not the Slovak one", async () => {
		const res = await proxy(req("/it/barre-portatutto/subaru/legacy-kombi/bp"));
		expect(res.status).toBe(301);
		expect(targetOf(res)?.pathname).toBe("/it/barre-portatutto/subaru/legacy-kombi/bh");
	});

	it("sends the client router's .rsc request to the plain page", async () => {
		const [{ market, from, to }] = entries;
		const res = await proxy(req(`/${market}${from}.rsc`));
		expect(res.status).toBe(301);
		expect(targetOf(res)?.pathname).toBe(`/${market}${to}`);
	});

	it("keeps the query string", async () => {
		const [{ market, from }] = entries;
		const res = await proxy(req(`/${market}${from}?utm_source=newsletter`));
		expect(targetOf(res)?.search).toBe("?utm_source=newsletter");
	});

	it("moves a retired root, and everything below it, in one hop", async () => {
		for (const market of Object.keys(CHANNEL_MAP)) {
			const roots = CATALOG_REDIRECTS.roots[catalogLanguageForMarket(market) ?? ""] ?? {};
			for (const [from, to] of Object.entries(roots)) {
				const res = await proxy(req(`/${market}${from}/bmw/x3`));
				expect(res.status, `/${market}${from}/bmw/x3`).toBe(301);
				expect(targetOf(res)?.pathname).toBe(`/${market}${to}/bmw/x3`);
			}
		}
	});

	it("leaves the replacement pages, and the rest of the tree, to the category rewrite", async () => {
		const slovak = entries.filter((entry) => entry.market === "sk").map((entry) => `/sk${entry.to}`);
		for (const path of ["/sk/stresne-nosice/bmw/x3/g01", ...slovak]) {
			const res = await proxy(req(path));
			expect(res.status, path).not.toBe(301);
			expect(res.headers.get("x-middleware-rewrite"), path).toContain("/sk-eur/categories/");
		}
	});

	it("does not answer a path in a market whose language did not retire it", async () => {
		const slovak = CATALOG_REDIRECTS.exact.sk ?? {};
		const foreign = entries.find(
			(entry) => catalogLanguageForMarket(entry.market) !== "sk" && !(entry.from in slovak),
		);
		expect(foreign, "the table needs a path only another language retired").toBeDefined();
		const res = await proxy(req(`/sk${foreign!.from}`));
		expect(res.status).not.toBe(301);
		expect(res.headers.get("location")).toBeNull();
	});
});

/**
 * COMMERCE-2 M1: a foreign market's category root is localized (`/cz/stresni-nosice`), and
 * Slovakia keeps `/sk/stresne-nosice`. Driven from the route table, so every market is walked:
 * the root, a make, a model and a generation under it, the old Slovak spelling as a one-hop
 * alias, the RELEASE-4 pages each foreign catalogue still publishes under the Slovak root (served
 * at the market's spelling since 2026-11-28, like every other such page), and the retired BP/TQ
 * pages spelled either way.
 */
describe("localized category roots (COMMERCE-2 M1)", () => {
	const roots = categoryRouteTable().filter((row) => row.baseSlug === "stresne-nosice");
	const foreign = roots.filter((row) => row.market !== "sk");
	const location = (res: Response) => {
		const value = res.headers.get("location");
		return value ? new URL(value) : null;
	};

	it("covers all twelve markets", () => {
		expect(roots.map((row) => row.market)).toEqual(Object.keys(CHANNEL_MAP));
	});

	it("carries the canonical root, and a make, model and generation below it, onto the category route", async () => {
		for (const row of roots) {
			for (const tail of ["", "/skoda", "/skoda/octavia-combi", "/skoda/octavia-combi/nx"]) {
				const path = `/${row.market}/${row.segment}${tail}`;
				const res = await proxy(req(path));
				expect(res.status, path).not.toBe(301);
				expect(res.headers.get("location"), path).toBeNull();
				expect(res.headers.get("x-middleware-rewrite"), path).toContain(
					`/${row.channel}/categories/${row.segment}${tail}`,
				);
			}
		}
	});

	it("keeps the RSC suffix on the localized rewrite", async () => {
		const res = await proxy(req("/cz/stresni-nosice/skoda.rsc"));
		expect(res.headers.get("x-middleware-rewrite")).toContain("/cz-czk/categories/stresni-nosice/skoda.rsc");
	});

	it("301s the Slovak spelling abroad to the localized root, in one hop, query kept", async () => {
		for (const row of foreign) {
			for (const tail of ["", "/skoda", "/skoda/octavia-combi/nx"]) {
				const path = `/${row.market}/stresne-nosice${tail}?utm_source=x`;
				const res = await proxy(req(path));
				expect(res.status, path).toBe(301);
				expect(location(res)?.pathname, path).toBe(`/${row.market}/${row.segment}${tail}`);
				expect(location(res)?.search, path).toBe("?utm_source=x");
			}
		}
	});

	it("sends an .rsc request on the Slovak spelling to the plain localized page", async () => {
		const res = await proxy(req("/at/stresne-nosice/bmw.rsc"));
		expect(res.status).toBe(301);
		expect(location(res)?.pathname).toBe("/at/dachtraeger/bmw");
	});

	/**
	 * Golf Variant BA5, H-1 Van A1 and Legacy Kombi BH: pages CFM publishes in every foreign artifact under
	 * the Slovak root because they have no text of their own. Until 2026-11-28 a hand-made list kept them
	 * at the Slovak address abroad (`/it/stresne-nosice/subaru/legacy-kombi/bh`, linked so from the Legacy
	 * Kombi page), while 754 pages of the same kind were served at the market's spelling. The route finds
	 * such a page under either root (`resolveVehiclePath`), so the market's spelling is the address.
	 */
	const RELEASE_4 = [
		"/hyundai/h-1-van/a1",
		"/subaru/legacy-kombi/bh",
		"/volkswagen/golf-variant/ba5",
	] as const;

	it("serves the RELEASE-4 pages at the market's own spelling", async () => {
		let checked = 0;
		for (const row of foreign) {
			for (const tail of RELEASE_4) {
				const url = `/${row.market}/${row.segment}${tail}`;
				const res = await proxy(req(url));
				expect(res.status, url).not.toBe(301);
				expect(res.headers.get("location"), url).toBeNull();
				expect(res.headers.get("x-middleware-rewrite"), url).toContain(
					`/${row.channel}/categories/${row.segment}${tail}`,
				);
				checked += 1;
			}
		}
		expect(checked).toBe(11 * 3);
	});

	it("sends the Slovak spelling of a RELEASE-4 page to the market's spelling in one hop", async () => {
		for (const row of foreign) {
			for (const tail of RELEASE_4) {
				const res = await proxy(req(`/${row.market}/stresne-nosice${tail}`));
				expect(res.status, `${row.market}${tail}`).toBe(301);
				expect(location(res)?.pathname, `${row.market}${tail}`).toBe(`/${row.market}/${row.segment}${tail}`);
			}
		}
	});

	it("still answers the retired BP and TQ pages, spelled either way, with their replacement directly", async () => {
		for (const row of foreign) {
			for (const [from, to] of [
				["/stresne-nosice/subaru/legacy-kombi/bp", `/${row.segment}/subaru/legacy-kombi/bh`],
				[`/${row.segment}/subaru/legacy-kombi/bp`, `/${row.segment}/subaru/legacy-kombi/bh`],
				["/stresne-nosice/hyundai/h-1-van/tq", `/${row.segment}/hyundai/h-1-van/a1`],
				[`/${row.segment}/hyundai/h-1-van/tq`, `/${row.segment}/hyundai/h-1-van/a1`],
			]) {
				const res = await proxy(req(`/${row.market}${from}`));
				expect(res.status, `/${row.market}${from}`).toBe(301);
				expect(location(res)?.pathname, `/${row.market}${from}`).toBe(`/${row.market}${to}`);
			}
		}
	});

	it("never sends anyone through two hops or round a loop", async () => {
		const paths = foreign.flatMap((row) => [
			`/${row.market}/stresne-nosice`,
			`/${row.market}/stresne-nosice/subaru/legacy-kombi`,
			`/${row.market}/stresne-nosice/subaru/legacy-kombi/bp`,
			`/${row.market}/${row.segment}/subaru/legacy-kombi/bh`,
			`/${row.market}/categories/stresne-nosice`,
			`/${row.market}/categories/${row.segment}`,
			`/${row.market}/categories/nordrive-stresne-nosice`,
			...(row.market === "es" ? ["/es/bacas-de-techo/bmw/x3", "/es/bacas-de-techo"] : []),
		]);
		for (const path of paths) {
			const first = await proxy(req(path));
			const target = location(first);
			if (!target) continue;
			const second = await proxy(req(target.pathname));
			expect([301, 302, 307, 308], `${path} -> ${target.pathname}`).not.toContain(second.status);
		}
	});

	it("308s the retired /categories/ form straight to the canonical root of the market", async () => {
		for (const row of roots) {
			for (const spelling of new Set(["stresne-nosice", row.segment])) {
				const path = `/${row.market}/categories/${spelling}`;
				const res = await proxy(req(path));
				expect(res.status, path).toBe(308);
				expect(location(res)?.pathname, path).toBe(`/${row.market}/${row.segment}`);
			}
		}
	});

	it("gives the Nordrive shelf a root URL of its own, localized abroad, with no /categories/ left", async () => {
		const shelves = categoryRouteTable().filter((row) => row.baseSlug === "nordrive-stresne-nosice");
		expect(shelves.map((row) => row.market)).toEqual(Object.keys(CHANNEL_MAP));
		for (const row of shelves) {
			expect(row.path, row.market).toBe(`/${row.market}/${row.segment}`);
			const canonical = await proxy(req(row.path));
			expect(canonical.headers.get("location"), row.path).toBeNull();
			expect(canonical.headers.get("x-middleware-rewrite"), row.path).toContain(
				`/${row.channel}/categories/${row.segment}`,
			);
			// The retired form, Slovak or localized, goes to the market's root in ONE hop.
			for (const spelling of new Set(["nordrive-stresne-nosice", row.segment])) {
				const retired = await proxy(req(`/${row.market}/categories/${spelling}`));
				expect(retired.status, `${row.market} ${spelling}`).toBe(308);
				expect(location(retired)?.pathname, `${row.market} ${spelling}`).toBe(row.path);
			}
			if (row.market === "sk") continue;
			// The Slovak spelling at a foreign market's root is the same one-hop alias as the roof racks'.
			const alias = await proxy(req(`/${row.market}/nordrive-stresne-nosice`));
			expect(alias.status, row.path).toBe(301);
			expect(location(alias)?.pathname, row.path).toBe(row.path);
		}
	});

	it("leaves a category Saleor translated and the table does not map under /categories/ abroad", async () => {
		// `/de/categories/fahrradtraeger` is the link the category navigation builds from Saleor's
		// translated slug. The proxy cannot know that spelling without an upstream call, so it is not
		// redirected to a root that would answer not-found; the page resolves it. The base slug IS known.
		const translated = await proxy(req("/de/categories/fahrradtraeger"));
		expect(translated.status).not.toBe(308);
		expect(translated.headers.get("x-middleware-rewrite")).toContain("/de-eur/categories/fahrradtraeger");

		const base = await proxy(req("/de/categories/nosice-bicyklov"));
		expect(base.status).toBe(308);
		expect(location(base)?.pathname).toBe("/de/nosice-bicyklov");
	});

	it("does not treat another language's spelling as a category", async () => {
		const res = await proxy(req("/cz/dachtraeger"));
		expect(res.headers.get("location")).toBeNull();
		expect(res.headers.get("x-middleware-rewrite")).toContain("/cz-czk/dachtraeger");
		expect(res.headers.get("x-middleware-rewrite")).not.toContain("/categories/");
	});

	it("leaves Slovakia exactly as it was", async () => {
		const root = await proxy(req("/sk/stresne-nosice/skoda/octavia-combi/nx"));
		expect(root.headers.get("location")).toBeNull();
		expect(root.headers.get("x-middleware-rewrite")).toContain(
			"/sk-eur/categories/stresne-nosice/skoda/octavia-combi/nx",
		);

		const czechSpelling = await proxy(req("/sk/stresni-nosice"));
		expect(czechSpelling.headers.get("location")).toBeNull();
		expect(czechSpelling.headers.get("x-middleware-rewrite")).not.toContain("/categories/");
	});
});

/**
 * The car-fridge category has one address per market (2026-10-08). The menu and the home page link
 * its base slug and the product page links the slug CFM translated it to, under `/categories/`, so
 * `/de/autochladnicky` and `/de/categories/kuehlboxen-fuers-auto` both answered the same page.
 * Every old spelling now goes to the market's one address, in one hop.
 */
describe("the car-fridge category address", () => {
	const rows = categoryRouteTable().filter((row) => row.baseSlug === "autochladnicky");
	const abroad = rows.filter((row) => row.segment !== row.baseSlug);
	const location = (res: Response) => {
		const value = res.headers.get("location");
		return value ? new URL(value) : null;
	};

	it("has an address in all twelve markets, localized in ten of them", () => {
		expect(rows.map((row) => row.market)).toEqual(Object.keys(CHANNEL_MAP));
		expect(abroad.map((row) => row.market)).toEqual([
			"de",
			"at",
			"pl",
			"hu",
			"it",
			"fr",
			"es",
			"ro",
			"us",
			"ca",
		]);
	});

	it("serves the market's own address with no redirect, onto the category route", async () => {
		expect(rows).toHaveLength(12);
		for (const row of rows) {
			const res = await proxy(req(row.path));
			expect(res.headers.get("location"), row.path).toBeNull();
			expect(res.headers.get("x-middleware-rewrite"), row.path).toContain(
				`/${row.channel}/categories/${row.segment}`,
			);
		}
	});

	it("sends the Slovak spelling abroad to it with a 301, query kept", async () => {
		expect(abroad).toHaveLength(10);
		for (const row of abroad) {
			const res = await proxy(req(`/${row.market}/autochladnicky?utm_source=x`));
			expect(res.status, row.market).toBe(301);
			expect(location(res)?.pathname, row.market).toBe(row.path);
			expect(location(res)?.search, row.market).toBe("?utm_source=x");
		}
	});

	it("sends the /categories/ spellings, the base slug and the translated one, to it with a 308", async () => {
		expect(rows).toHaveLength(12);
		for (const row of rows) {
			for (const spelling of new Set([row.baseSlug, row.segment])) {
				const res = await proxy(req(`/${row.market}/categories/${spelling}`));
				expect(res.status, `${row.market} ${spelling}`).toBe(308);
				expect(location(res)?.pathname, `${row.market} ${spelling}`).toBe(row.path);
			}
		}
	});

	it("leaves a translated slug the table does not hold under /categories/, where the page resolves it", async () => {
		// Whatever Saleor holds if it is not what the table says: the link built from it still opens
		// the page (the lookup asks the base slug first, then the translated one), it is just not moved.
		const res = await proxy(req("/de/categories/kuehlboxen-auto"));
		expect(res.status).not.toBe(308);
		expect(res.headers.get("x-middleware-rewrite")).toContain("/de-eur/categories/kuehlboxen-auto");
	});

	it("keeps Slovakia and Czechia on the base slug", async () => {
		for (const market of ["sk", "cz"]) {
			const res = await proxy(req(`/${market}/autochladnicky`));
			expect(res.headers.get("location"), market).toBeNull();
			expect(res.headers.get("x-middleware-rewrite"), market).toContain(
				`/${CHANNEL_MAP[market]!.saleorSlug}/categories/autochladnicky`,
			);
		}
	});
});

/**
 * The Nordrive Kargo van category (2026-10-30): CFM writes the translated slugs of the nine EU markets with the
 * Kargo products. The category is not in the build's own list; the running server learns it from Saleor, which
 * the test stands in for. The USA and Canada keep the base slug.
 */
describe("the Kargo category address", () => {
	const BASE = "kargo-stresne-nosice-a-stresne-kose-na-dodavky";
	const OLD = "stresne-nosice-a-kose-na-dodavky";
	const published = globalThis as typeof globalThis & { [LIVE_CATEGORY_SLUGS_KEY]?: ReadonlySet<string> };
	afterEach(() => {
		delete published[LIVE_CATEGORY_SLUGS_KEY];
	});
	const rows = categoryRouteTable().filter((row) => row.baseSlug === BASE);
	const eu = rows.filter((row) => !["sk", "us", "ca"].includes(row.market));
	const location = (res: Response) => {
		const value = res.headers.get("location");
		return value ? new URL(value) : null;
	};

	describe("once Saleor holds the new slug", () => {
		beforeEach(() => {
			published[LIVE_CATEGORY_SLUGS_KEY] = new Set([BASE]);
		});

		it("is served at the market's own address, onto the category route", async () => {
			expect(eu).toHaveLength(9);
			for (const row of rows) {
				const res = await proxy(req(row.path));
				expect(res.headers.get("location"), row.path).toBeNull();
				expect(res.headers.get("x-middleware-rewrite"), row.path).toContain(
					`/${row.channel}/categories/${row.segment}`,
				);
			}
		});

		it("sends the base slug in the nine EU markets to it with a 301, query kept", async () => {
			for (const row of eu) {
				const res = await proxy(req(`/${row.market}/${BASE}?utm_source=x`));
				expect(res.status, row.market).toBe(301);
				expect(location(res)?.pathname, row.market).toBe(row.path);
				expect(location(res)?.search, row.market).toBe("?utm_source=x");
			}
		});

		it("sends the old Slovak root, in every market, straight to the market's new address", async () => {
			for (const row of rows) {
				const res = await proxy(req(`/${row.market}/${OLD}?utm_source=x`));
				expect(res.status, row.market).toBe(301);
				expect(location(res)?.pathname, row.market).toBe(row.path);
				expect(location(res)?.search, row.market).toBe("?utm_source=x");
			}
		});

		it("keeps what is below the old root and answers the router's .rsc request", async () => {
			const res = await proxy(req(`/sk/${OLD}/anything`));
			expect(location(res)?.pathname).toBe(`/sk/${BASE}/anything`);
			const rsc = await proxy(req(`/sk/${OLD}.rsc`));
			expect(rsc.status).toBe(301);
			expect(location(rsc)?.pathname).toBe(`/sk/${BASE}`);
		});

		it("never sends the new address anywhere", async () => {
			const res = await proxy(req(`/sk/${BASE}`));
			expect(res.status).not.toBe(301);
			expect(res.headers.get("location")).toBeNull();
		});
	});

	describe("before CFM has renamed the category in Saleor", () => {
		it("keeps the old Slovak root as the live category", async () => {
			published[LIVE_CATEGORY_SLUGS_KEY] = new Set([OLD]);
			const res = await proxy(req(`/sk/${OLD}`));
			expect(res.status).not.toBe(301);
			expect(res.headers.get("location")).toBeNull();
			expect(res.headers.get("x-middleware-rewrite")).toContain(`/sk-eur/categories/${OLD}`);
		});

		it("moves nobody while the old and the new slug are both there", async () => {
			published[LIVE_CATEGORY_SLUGS_KEY] = new Set([OLD, BASE]);
			const res = await proxy(req(`/sk/${OLD}`));
			expect(res.headers.get("location")).toBeNull();
		});

		it("moves nobody when Saleor's list is not loaded", async () => {
			const res = await proxy(req(`/sk/${OLD}`));
			expect(res.status).not.toBe(301);
		});
	});
});

/**
 * The Thule roof-rack category has one address per market (2026-10-11), like the car fridges. CFM writes the
 * Thule sets to the foreign markets with the category's translated slug (`thule-dachtraeger`, in the USA and
 * Canada `thule-roof-racks`), which the product page links under `/categories/`, while the base slug answered
 * at the root: two addresses for one category. Every old spelling now goes to the market's one address, in
 * one hop.
 */
describe("the Thule category address", () => {
	const rows = categoryRouteTable().filter((row) => row.baseSlug === "thule-stresne-nosice");
	const abroad = rows.filter((row) => row.segment !== row.baseSlug);
	const location = (res: Response) => {
		const value = res.headers.get("location");
		return value ? new URL(value) : null;
	};

	it("has an address in all twelve markets, localized in every one but Slovakia", () => {
		const foreign = ["cz", "de", "at", "pl", "hu", "it", "fr", "es", "ro", "us", "ca"];
		expect(rows.map((row) => row.market)).toEqual(Object.keys(CHANNEL_MAP));
		expect(abroad.map((row) => row.market)).toEqual(foreign);
	});

	it("serves the market's own address with no redirect, onto the category route", async () => {
		expect(rows).toHaveLength(12);
		for (const row of rows) {
			const res = await proxy(req(row.path));
			expect(res.headers.get("location"), row.path).toBeNull();
			expect(res.headers.get("x-middleware-rewrite"), row.path).toContain(
				`/${row.channel}/categories/${row.segment}`,
			);
		}
	});

	it("sends the Slovak spelling abroad to it with a 301, query kept", async () => {
		expect(abroad).toHaveLength(11);
		for (const row of abroad) {
			const res = await proxy(req(`/${row.market}/thule-stresne-nosice?utm_source=x`));
			expect(res.status, row.market).toBe(301);
			expect(location(res)?.pathname, row.market).toBe(row.path);
			expect(location(res)?.search, row.market).toBe("?utm_source=x");
		}
	});

	it("sends the /categories/ spellings, the base slug and the translated one, to it with a 308", async () => {
		expect(rows).toHaveLength(12);
		for (const row of rows) {
			for (const spelling of new Set([row.baseSlug, row.segment])) {
				const res = await proxy(req(`/${row.market}/categories/${spelling}`));
				expect(res.status, `${row.market} ${spelling}`).toBe(308);
				expect(location(res)?.pathname, `${row.market} ${spelling}`).toBe(row.path);
			}
		}
	});

	it("does not take another language's spelling for a category", async () => {
		for (const path of ["/cz/thule-dachtraeger", "/us/thule-dachtraeger", "/cz/thule-roof-racks"]) {
			const res = await proxy(req(path));
			expect(res.status, path).not.toBe(301);
			expect(res.status, path).not.toBe(308);
			expect(res.headers.get("x-middleware-rewrite"), path).not.toContain("/categories/");
		}
	});

	it("keeps Slovakia on the base slug", async () => {
		const res = await proxy(req("/sk/thule-stresne-nosice"));
		expect(res.headers.get("location")).toBeNull();
		expect(res.headers.get("x-middleware-rewrite")).toContain("/sk-eur/categories/thule-stresne-nosice");
	});

	it("gives the USA and Canada the English address CFM wrote for both, and moves the old spellings to it", async () => {
		for (const market of ["us", "ca"]) {
			const channel = CHANNEL_MAP[market]!.saleorSlug;
			const own = await proxy(req(`/${market}/thule-roof-racks`));
			expect(own.headers.get("location"), market).toBeNull();
			expect(own.headers.get("x-middleware-rewrite"), market).toContain(
				`/${channel}/categories/thule-roof-racks`,
			);
			const base = await proxy(req(`/${market}/thule-stresne-nosice?utm_source=x`));
			expect(base.status, market).toBe(301);
			expect(location(base)?.pathname, market).toBe(`/${market}/thule-roof-racks`);
			expect(location(base)?.search, market).toBe("?utm_source=x");
			for (const spelling of ["thule-stresne-nosice", "thule-roof-racks"]) {
				const legacy = await proxy(req(`/${market}/categories/${spelling}`));
				expect(legacy.status, `${market} ${spelling}`).toBe(308);
				expect(location(legacy)?.pathname, `${market} ${spelling}`).toBe(`/${market}/thule-roof-racks`);
			}
		}
	});
});

/**
 * The snow-chain category has one address per market (2026-11-08). CFM writes the 145 chains to the nine EU markets with
 * the category's translated slug (`schneeketten`, `holancok`, …), which the product page links under `/categories/`,
 * while the base slug answered at the root: two addresses for one category, one of them a Slovak word in the German
 * shop. The USA, Canada and Slovakia keep the base slug: CFM writes no English slug in this run.
 */
describe("the snow-chain category address", () => {
	const BASE = "snehove-retaze";
	const rows = categoryRouteTable().filter((row) => row.baseSlug === BASE);
	const abroad = rows.filter((row) => row.segment !== row.baseSlug);
	const location = (res: Response) => {
		const value = res.headers.get("location");
		return value ? new URL(value) : null;
	};

	it("has a localized address in the nine EU markets and the base slug in Slovakia, the USA and Canada", () => {
		expect(rows.map((row) => row.market)).toEqual(Object.keys(CHANNEL_MAP));
		expect(abroad.map((row) => row.market)).toEqual(["cz", "de", "at", "pl", "hu", "it", "fr", "es", "ro"]);
		expect(rows.filter((row) => row.segment === BASE).map((row) => row.market)).toEqual(["sk", "us", "ca"]);
	});

	it("serves the market's own address with no redirect, onto the category route", async () => {
		expect(rows).toHaveLength(12);
		for (const row of rows) {
			const res = await proxy(req(row.path));
			expect(res.headers.get("location"), row.path).toBeNull();
			expect(res.headers.get("x-middleware-rewrite"), row.path).toContain(
				`/${row.channel}/categories/${row.segment}`,
			);
		}
	});

	it("sends the Slovak spelling to the EU markets' own address with a 301, query kept", async () => {
		expect(abroad).toHaveLength(9);
		for (const row of abroad) {
			const res = await proxy(req(`/${row.market}/${BASE}?tyres=1&utm_source=x`));
			expect(res.status, row.market).toBe(301);
			expect(location(res)?.pathname, row.market).toBe(row.path);
			expect(location(res)?.search, row.market).toBe("?tyres=1&utm_source=x");
		}
	});

	it("sends the /categories/ spellings, the base slug and the translated one, to it with a 308", async () => {
		for (const row of rows) {
			for (const spelling of new Set([row.baseSlug, row.segment])) {
				const res = await proxy(req(`/${row.market}/categories/${spelling}`));
				expect(res.status, `${row.market} ${spelling}`).toBe(308);
				expect(location(res)?.pathname, `${row.market} ${spelling}`).toBe(row.path);
			}
		}
	});

	it("does not take another language's spelling for a category", async () => {
		for (const path of ["/cz/schneeketten", "/de/snehove-retezy", "/us/schneeketten", "/sk/schneeketten"]) {
			const res = await proxy(req(path));
			expect(res.status, path).not.toBe(301);
			expect(res.status, path).not.toBe(308);
			expect(res.headers.get("x-middleware-rewrite"), path).not.toContain("/categories/");
		}
	});

	it("keeps Slovakia, the USA and Canada where they were: the base slug, no redirect", async () => {
		for (const row of rows.filter((candidate) => candidate.segment === BASE)) {
			const res = await proxy(req(`/${row.market}/${BASE}?tyres=1`));
			expect(res.headers.get("location"), row.market).toBeNull();
			expect(res.headers.get("x-middleware-rewrite"), row.market).toContain(
				`/${row.channel}/categories/${BASE}`,
			);
		}
	});

	it("takes Austria to the German spelling, which it reads, and nothing to a spelling of its own", async () => {
		const res = await proxy(req(`/at/${BASE}`));
		expect(res.status).toBe(301);
		expect(location(res)?.pathname).toBe("/at/schneeketten");
		const own = await proxy(req("/at/schneeketten"));
		expect(own.headers.get("location")).toBeNull();
		expect(own.headers.get("x-middleware-rewrite")).toContain("/at-eur/categories/schneeketten");
	});
});

describe("approved vehicle pictures", () => {
	it("are handed to their route, which answers the 404 for a file the market may not have", async () => {
		const res = await proxy(req("/vehicle-media/sk/maky_vehicle_media-a5da701589eadce9.avif"));
		expect(res.headers.get("x-middleware-rewrite")).toBeNull();
		expect(res.headers.get("x-middleware-next")).toBe("1");
	});
});

describe("product feeds for Merchant Center", () => {
	it("hands /feeds/<file> to its route, which answers the 404 for a name it does not serve", async () => {
		for (const path of ["/feeds/google-sk.xml.gz", "/feeds/anything-else"]) {
			const res = await proxy(req(path));
			expect(res.status, path).not.toBe(404);
			expect(res.headers.get("x-middleware-rewrite"), path).toBeNull();
			expect(res.headers.get("x-middleware-next"), path).toBe("1");
		}
	});
});

/**
 * The two roof-rack part categories have one address per market (2026-11-15). CFM wrote the first four foot packs to
 * the nine EU markets with the categories' translated slugs (`fusssaetze-fuer-dachtraeger`, …), which the product page
 * linked under `/categories/`, while the base slug answered at the root: `/de/patky-stresnych-nosicov`, a Slovak word in
 * the German shop. Austria has a spelling of its own. Slovakia, the USA and Canada keep the base slug, which the
 * running server learns from Saleor's category list (the categories are newer than the build's own list).
 */
describe.each(["diely-stresnych-nosicov", "patky-stresnych-nosicov"])(
	"the roof-rack part category address: %s",
	(BASE) => {
		const rows = categoryRouteTable().filter((row) => row.baseSlug === BASE);
		const abroad = rows.filter((row) => row.segment !== row.baseSlug);
		const published = globalThis as typeof globalThis & { [LIVE_CATEGORY_SLUGS_KEY]?: ReadonlySet<string> };
		const location = (res: Response) => {
			const value = res.headers.get("location");
			return value ? new URL(value) : null;
		};
		afterEach(() => {
			delete published[LIVE_CATEGORY_SLUGS_KEY];
		});

		it("has a localized address in the nine EU markets and the base slug in Slovakia, the USA and Canada", () => {
			expect(rows.map((row) => row.market)).toEqual(Object.keys(CHANNEL_MAP));
			expect(abroad.map((row) => row.market)).toEqual(["cz", "de", "at", "pl", "hu", "it", "fr", "es", "ro"]);
			expect(rows.filter((row) => row.segment === BASE).map((row) => row.market)).toEqual(["sk", "us", "ca"]);
		});

		it("serves the EU markets' own address with no redirect, onto the category route, before Saleor's list is read", async () => {
			expect(abroad).toHaveLength(9);
			for (const row of abroad) {
				const res = await proxy(req(row.path));
				expect(res.headers.get("location"), row.path).toBeNull();
				expect(res.headers.get("x-middleware-rewrite"), row.path).toContain(
					`/${row.channel}/categories/${row.segment}`,
				);
			}
		});

		it("sends the Slovak spelling to the EU markets' own address with a 301, query kept", async () => {
			for (const row of abroad) {
				const res = await proxy(req(`/${row.market}/${BASE}?utm_source=x`));
				expect(res.status, row.market).toBe(301);
				expect(location(res)?.pathname, row.market).toBe(row.path);
				expect(location(res)?.search, row.market).toBe("?utm_source=x");
			}
		});

		it("sends the /categories/ spellings, the base slug and the translated one, to it with a 308", async () => {
			for (const row of abroad) {
				for (const spelling of new Set([row.baseSlug, row.segment])) {
					const res = await proxy(req(`/${row.market}/categories/${spelling}`));
					expect(res.status, `${row.market} ${spelling}`).toBe(308);
					expect(location(res)?.pathname, `${row.market} ${spelling}`).toBe(row.path);
				}
			}
		});

		it("gives Austria and Germany each their own spelling, and sends the other's nowhere", async () => {
			const at = rows.find((row) => row.market === "at")!;
			const de = rows.find((row) => row.market === "de")!;
			expect(at.segment).not.toBe(de.segment);
			for (const [market, foreign] of [
				["at", de.segment],
				["de", at.segment],
				["cz", de.segment],
				["sk", de.segment],
			] as const) {
				const res = await proxy(req(`/${market}/${foreign}`));
				expect(res.status, `${market} ${foreign}`).not.toBe(301);
				expect(res.status, `${market} ${foreign}`).not.toBe(308);
				expect(res.headers.get("x-middleware-rewrite"), `${market} ${foreign}`).not.toContain("/categories/");
			}
		});

		it("keeps Slovakia where it was once the server has read the category from Saleor: the base slug, no redirect", async () => {
			published[LIVE_CATEGORY_SLUGS_KEY] = new Set([BASE]);
			const res = await proxy(req(`/sk/${BASE}`));
			expect(res.headers.get("location")).toBeNull();
			expect(res.headers.get("x-middleware-rewrite")).toContain(`/sk-eur/categories/${BASE}`);
		});
	},
);

describe("sitemap index and shards (COMMERCE-2 M5)", () => {
	it("hands /sitemap.xml and the shards to their routes, not to the invalid-first-segment 404", async () => {
		for (const path of ["/sitemap.xml", "/sitemaps/sk-products-1.xml", "/sitemaps/sk-pages-1.xml"]) {
			const res = await proxy(req(path));
			expect(res.status, path).not.toBe(404);
			expect(res.headers.get("x-middleware-rewrite"), path).toBeNull();
			expect(res.headers.get("x-middleware-next"), path).toBe("1");
		}
	});
});
