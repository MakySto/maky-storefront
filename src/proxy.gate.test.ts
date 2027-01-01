import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	UNCOVERED_MARKET,
	mockUncoveredMarket,
	restoreChannelMap,
} from "./lib/legal/uncovered-market.testkit";
import { LEGACY_PRODUCT_SLUG_REDIRECTS } from "./lib/product-redirects";
import { resetRouteExistenceStateForTests, routeExistenceStats } from "./lib/route-existence";
import { MARKET_ROOT_SEGMENTS } from "./lib/routing.generated";
import { proxy } from "./proxy";

// The proxy starts a background refresh of the live category list on every market URL, and that is a
// `fetch` of its own. Everything in this file is about the fetches `proxy()` makes for something
// else, and counts them, so the list is stood down here: it has its own tests
// (`lib/live-categories.test.ts`), and what the proxy does with it is pinned in `proxy.test.ts`.
vi.mock("./lib/live-categories", () => ({ keepLiveCategoriesFresh: vi.fn() }));

/**
 * The proxy with the resource-existence gate ARMED.
 *
 * src/proxy.test.ts runs every one of its cases with the gate off, which is the
 * shipping configuration — but it meant the gate's integration into the proxy had
 * no coverage at all, and that is where the status codes are decided.
 *
 * These call `proxy()` directly, so they see inputs Next's own URL handling would
 * reject before the proxy ever runs. That is a feature for the malformed-URL cases
 * below — they pin that `classifyRoute` cannot throw whatever it is handed — but
 * it means a green run here is NOT evidence about the status a real server
 * returns. The acceptance run against `next build` + `next start` is; see
 * docs/design/seo-hard-404-analysis-20260806.md.
 *
 * Two rules for everything below:
 *
 *   1. Assert the `x-maky-gate` header, not only the status. A 200 alone cannot
 *      tell "the gate said exists" from "the gate never ran".
 *   2. Assert the stub's call count. That is the only way to prove a *lookup* was
 *      skipped rather than merely producing the same answer.
 *
 * The endpoint is deliberately unroutable, so a test that forgets to stub `fetch`
 * fails instead of reaching the real Saleor.
 */

const ENDPOINT = "https://saleor.invalid/graphql/";

const ENV_KEYS = [
	"ROUTE_EXISTENCE_GATE",
	"ROUTE_EXISTENCE_MARKETS",
	"ROUTE_EXISTENCE_FAMILIES",
	"NEXT_PUBLIC_SALEOR_API_URL",
];

const req = (path: string) => new NextRequest(new URL(`https://maky.store${path}`));

/** A Saleor response shaped exactly like the real one. */
const saleor = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function arm({ markets = "sk", families = "product" } = {}) {
	process.env.ROUTE_EXISTENCE_GATE = "on";
	process.env.ROUTE_EXISTENCE_MARKETS = markets;
	process.env.ROUTE_EXISTENCE_FAMILIES = families;
}

type GraphQLBody = { query: string; variables: Record<string, string | undefined> };

const bodyOf = (init: RequestInit): GraphQLBody => JSON.parse(String(init.body)) as GraphQLBody;

/** Stub the upstream and hand back the mock, so every test can count the calls. */
function upstream(reply: (vars: Record<string, string | undefined>) => Response) {
	const mock = vi.fn(async (_url: string, init: RequestInit) => reply(bodyOf(init).variables));
	vi.stubGlobal("fetch", mock);
	return mock;
}

/** The GraphQL variables of the n-th upstream call. */
const varsOfCall = (mock: ReturnType<typeof upstream>, n = 0) => bodyOf(mock.mock.calls[n][1]).variables;

const exists = () => saleor({ data: { product: { id: "p1" } } });
const absent = () => saleor({ data: { product: null } });

beforeEach(() => {
	// The LRU, the breaker and the in-flight counter are module state. Without
	// this, one faulting test opens the breaker for every test after it.
	resetRouteExistenceStateForTests();
	process.env.NEXT_PUBLIC_SALEOR_API_URL = ENDPOINT;
	arm();
});

afterEach(() => {
	for (const key of ENV_KEYS) delete process.env[key];
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	// One case below mocks `@/lib/channel-map` and re-imports the proxy. Resetting the
	// module graph here keeps that from leaking into the rest of the run.
	restoreChannelMap();
});

describe("an absent resource becomes a real 404", () => {
	it("404s a product the authority says is not there", async () => {
		const mock = upstream(absent);
		const res = await proxy(req("/sk/seo-canary-missing-product"));

		expect(res.status).toBe(404);
		expect(res.headers.get("x-maky-gate")).toBe("product:absent");
		expect(res.headers.get("x-robots-tag")).toBe("noindex");
		expect(res.headers.get("x-middleware-rewrite")).toMatch(/\/_not-found$/);
		expect(mock).toHaveBeenCalledTimes(1);
	});

	it("leaves a product that exists exactly as it was", async () => {
		const mock = upstream(exists);
		const res = await proxy(req("/sk/stresny-box-thule-force-3-xxl-sport-645300"));

		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-maky-gate")).toBe("product:exists");
		expect(res.headers.get("x-channel")).toBe("sk-eur");
		expect(res.headers.get("set-cookie")).toContain("maky-market=sk");
		expect(mock).toHaveBeenCalledTimes(1);
	});
});

describe("an upstream that cannot answer fails OPEN", () => {
	// The whole safety argument. A Saleor blip must not become a field of 404s on
	// live, selling products.
	const faults: Array<[string, () => void]> = [
		["a 500", () => upstream(() => saleor({ data: { product: null } }, 500))],
		["GraphQL errors", () => upstream(() => saleor({ errors: [{ message: "boom" }] }))],
		[
			"malformed JSON",
			() =>
				vi.stubGlobal(
					"fetch",
					vi.fn(async () => new Response("<html>502</html>", { status: 200 })),
				),
		],
		[
			"a thrown request",
			() =>
				vi.stubGlobal(
					"fetch",
					vi.fn(async () => {
						throw new Error("aborted");
					}),
				),
		],
	];

	for (const [name, stub] of faults) {
		it(`serves 200, not 404, on ${name}`, async () => {
			stub();
			const res = await proxy(req(`/sk/produkt-pri-vypadku-${name.replace(/\W+/g, "-")}`));

			expect(res.status).not.toBe(404);
			expect(res.headers.get("x-maky-gate")).toBe("product:unknown");
			expect(res.headers.get("x-channel")).toBe("sk-eur");
		});
	}

	it("opens the breaker after repeated faults and stops calling upstream", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const mock = upstream(() => saleor({ errors: [{ message: "down" }] }));

		for (let i = 0; i < 6; i++) await proxy(req(`/sk/vypadok-${i}`));
		expect(routeExistenceStats().breakerOpen).toBe(true);

		const before = mock.mock.calls.length;
		const res = await proxy(req("/sk/vypadok-po-otvoreni-breakera"));
		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-maky-gate")).toBe("product:unknown");
		expect(mock.mock.calls.length).toBe(before);
	});
});

describe("the flags decide whether a lookup happens at all", () => {
	it("does not look up a family that is not armed", async () => {
		arm({ families: "category" });
		const mock = upstream(absent);
		const res = await proxy(req("/sk/nejaky-produkt"));

		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-maky-gate")).toBe("product:not-armed");
		expect(mock).not.toHaveBeenCalled();
	});

	it("does not look up a market that is not armed", async () => {
		const mock = upstream(absent);
		const res = await proxy(req("/de/nejaky-produkt"));

		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-channel")).toBe("de-eur");
		expect(res.headers.get("x-maky-gate")).toBe("product:not-armed");
		expect(mock).not.toHaveBeenCalled();
	});

	it("attaches no header and makes no call when the gate is off entirely", async () => {
		for (const key of ENV_KEYS.slice(0, 3)) delete process.env[key];
		const mock = upstream(absent);
		const res = await proxy(req("/sk/nejaky-produkt"));

		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-maky-gate")).toBeNull();
		expect(mock).not.toHaveBeenCalled();
	});
});

describe("classifyRoute cannot be made to throw", () => {
	// Bare `decodeURIComponent` throws URIError on these. On a real server they
	// never arrive — nginx answers 400 and Next rejects the URL before the proxy
	// runs — so this is not the site-wide 500 it was reported to be. It is pinned
	// anyway: that they are unreachable is a property of nginx and of Next's URL
	// handling, not of this file.
	const malformed = ["/sk/%E0%A4%A", "/sk/%zz", "/sk/%", "/sk/collections/%E0%A4%A", "/sk/collections/%"];

	for (const path of malformed) {
		it(`serves ${path} without throwing`, async () => {
			const mock = upstream(absent);
			const res = await proxy(req(path));

			expect(res.status).not.toBe(500);
			expect(res.status).not.toBe(404);
			expect(res.headers.get("x-channel")).toBe("sk-eur");
			expect(mock).not.toHaveBeenCalled();
		});
	}

	it("still decodes a VALID escape and asks about the decoded slug", async () => {
		const mock = upstream(exists);
		const res = await proxy(req("/sk/100%25-bavlna"));

		expect(res.headers.get("x-maky-gate")).toBe("product:exists");
		expect(varsOfCall(mock).s).toBe("100%-bavlna");
	});
});

describe("real routes are never mistaken for products", () => {
	// Two of them exist only where ratings are switched on, so they are on here, as they are for a customer.
	beforeEach(() => vi.stubEnv("MAKY_REVIEWS_MARKETS", "sk"));
	afterEach(() => vi.unstubAllEnvs());

	// The stub answers `absent`, so a classification regression 404s loudly here
	// rather than silently passing.
	for (const segment of [...MARKET_ROOT_SEGMENTS]) {
		it(`never asks Saleor about /sk/${segment}`, async () => {
			const mock = upstream(absent);
			const res = await proxy(req(`/sk/${segment}`));
			if (segment === "cart") {
				expect(res.status).toBe(308);
				expect(res.headers.get("location")).toContain("/sk/kosik");
				expect(mock).not.toHaveBeenCalled();
				return;
			}

			expect(res.status).not.toBe(404);
			expect(res.headers.get("x-maky-gate")).toBe("unclassified");
			expect(mock).not.toHaveBeenCalled();
		});
	}

	for (const segment of ["ako-overujeme-hodnotenia", "hodnotenie-obchodu"]) {
		it(`answers 404 for /sk/${segment} while ratings are off, still without asking Saleor`, async () => {
			vi.stubEnv("MAKY_REVIEWS_MARKETS", "");
			const mock = upstream(absent);

			expect((await proxy(req(`/sk/${segment}`))).status).toBe(404);
			expect(mock).not.toHaveBeenCalled();
		});
	}

	it("leaves the market root alone", async () => {
		const mock = upstream(absent);
		const res = await proxy(req("/sk"));

		expect(res.status).not.toBe(404);
		expect(mock).not.toHaveBeenCalled();
	});
});

describe("the migrated product slugs survive the gate", () => {
	// TAZAR pilot, migrated 2026-07-28. If the gate asked only about the new slug
	// and Saleor had not yet converged, arming it would 404 ten live products at
	// once. The fallback lives in the gate itself, ahead of the verdict.
	for (const [legacy, current] of Object.entries(LEGACY_PRODUCT_SLUG_REDIRECTS)) {
		it(`308s /sk/products/${legacy.slice(0, 24)}… without consulting the gate`, async () => {
			const mock = upstream(absent);
			const res = await proxy(req(`/sk/products/${legacy}`));

			expect(res.status).toBe(308);
			expect(res.headers.get("location")).toContain(`/sk/${current}`);
			expect(mock).not.toHaveBeenCalled();
		});

		it(`does not 404 /sk/${current.slice(0, 24)}… when only the pre-migration slug resolves`, async () => {
			const mock = upstream((vars) => (vars.s === current ? absent() : exists()));
			const res = await proxy(req(`/sk/${current}`));

			expect(res.status).not.toBe(404);
			expect(res.headers.get("x-maky-gate")).toBe("product:exists");
			expect(mock).toHaveBeenCalledTimes(2);
		});
	}
});

describe("earlier rules still win over the gate", () => {
	it("redirects a Saleor slug before any lookup", async () => {
		const mock = upstream(absent);
		const res = await proxy(req("/sk-eur/categories/stresne-boxy"));

		expect(res.status).toBe(301);
		expect(mock).not.toHaveBeenCalled();
	});

	it("404s a market-scoped route from policy, without a lookup", async () => {
		// The point is that policy answers before the gate ever asks upstream, not that any
		// one market is empty. This said `/de/kontakt` until German landed, then `/pl/`,
		// `/it/`, `/es/` and finally `/us/` — and English was the last uncovered market, so
		// the borrowing had to stop. It now uses a synthetic market; see
		// `lib/legal/uncovered-market.testkit.ts`. Do not delete the assertion.
		mockUncoveredMarket();
		const { proxy: freshProxy } = await import("./proxy");
		const mock = upstream(exists);
		const res = await freshProxy(req(`/${UNCOVERED_MARKET}/kontakt`));

		expect(res.status).toBe(404);
		expect(mock).not.toHaveBeenCalled();
	});

	it("does not 404 that route in a market that does have copy", async () => {
		// The control. Without it the case above would still pass if the policy 404-ed
		// every market, or if the synthetic market were failing at the invalid-first-segment
		// gate instead of the policy one.
		const mock = upstream(exists);
		const res = await proxy(req("/us/kontakt"));

		expect(res.status).not.toBe(404);
		expect(mock).not.toHaveBeenCalled();
	});
});

describe("RSC and prefetch suffixes are one logical lookup", () => {
	it("normalizes .rsc, .json and .segment.rsc onto the same cache key", async () => {
		const mock = upstream(exists);

		await proxy(req("/sk/some-box"));
		await proxy(req("/sk/some-box.rsc"));
		await proxy(req("/sk/some-box.json"));
		await proxy(req("/sk/some-box/_segments/x.segment.rsc"));

		expect(mock).toHaveBeenCalledTimes(1);
		expect(varsOfCall(mock).s).toBe("some-box");
		expect(routeExistenceStats().size).toBe(1);
	});
});

describe("category and collection families", () => {
	// The slug is one from src/config/categories.ts on purpose, and it has to be.
	// Category URLs are root-level now, so the root is shared with 9,577 product
	// slugs and the catalogue is what tells the two apart. That means "an absent
	// category" is no longer any unknown slug — it is a slug we still ship in the
	// nav or the grid that Saleor no longer has, which is the case actually worth
	// 404ing. An unknown root slug is a product question; see the test below it.
	it("404s a catalogue category Saleor no longer has, asking the GLOBAL, channel-less question", async () => {
		arm({ families: "category" });
		const mock = upstream(() => saleor({ data: { category: null } }));
		const res = await proxy(req("/sk/snehove-retaze"));

		expect(res.status).toBe(404);
		expect(res.headers.get("x-maky-gate")).toBe("category:absent");
		// A category empty in THIS channel is a merchandising state, not a 404.
		expect(varsOfCall(mock).c).toBeUndefined();
	});

	it("treats an unknown root slug as a product, not a category", async () => {
		arm({ families: "category" });
		const mock = upstream(() => saleor({ data: { category: null } }));
		const res = await proxy(req("/sk/nieco-co-nikto-nepozna"));

		// product is not armed here, so no lookup and no 404 — but the point is the
		// FAMILY: ask Saleor `category(slug:)` about a product slug and it answers
		// "absent" truthfully, which would 404 the whole catalogue the day the gate
		// is armed for categories.
		expect(res.headers.get("x-maky-gate")).toBe("product:not-armed");
		expect(mock).not.toHaveBeenCalled();
	});

	it("does not let the gate see a retired /categories/ URL at all — it redirects first", async () => {
		arm({ families: "category" });
		const mock = upstream(() => saleor({ data: { category: null } }));
		const res = await proxy(req("/sk/categories/stresne-boxy"));

		expect(res.status).toBe(308);
		expect(mock).not.toHaveBeenCalled();
	});

	it("404s an absent collection, channel-scoped", async () => {
		arm({ families: "collection" });
		const mock = upstream(() => saleor({ data: { collection: null } }));
		const res = await proxy(req("/sk/collections/neexistujuca-kolekcia"));

		expect(res.status).toBe(404);
		expect(res.headers.get("x-maky-gate")).toBe("collection:absent");
		expect(varsOfCall(mock).c).toBe("sk-eur");
	});
});

/**
 * The configuration the Slovak rollout actually prescribes, exercised as one:
 *
 *   ROUTE_EXISTENCE_GATE=on
 *   ROUTE_EXISTENCE_MARKETS=sk
 *   ROUTE_EXISTENCE_FAMILIES=product,category
 *
 * Every case above arms exactly one family, which proves each path in isolation
 * and proves nothing about the pair. With 9 192 products going public behind
 * /sk/{slug} and their categories now behind /sk/{slug} as well, the pair is what
 * gets deployed — and the two share a namespace while taking different questions
 * upstream (one channel-scoped, one global), so "both armed" is worth one test of
 * its own.
 */
describe("the sk product + category rollout configuration", () => {
	const armed = () => arm({ markets: "sk", families: "product,category" });

	it("404s an absent product and an absent category in the same configuration", async () => {
		armed();
		upstream((vars) => (vars.c ? saleor({ data: { product: null } }) : saleor({ data: { category: null } })));

		const missingProduct = await proxy(req("/sk/nosic-ktory-neexistuje"));
		expect(missingProduct.status).toBe(404);
		expect(missingProduct.headers.get("x-maky-gate")).toBe("product:absent");

		const missingCategory = await proxy(req("/sk/snehove-retaze"));
		expect(missingCategory.status).toBe(404);
		expect(missingCategory.headers.get("x-maky-gate")).toBe("category:absent");
	});

	it("lets a live product and a live category through", async () => {
		armed();
		upstream((vars) => (vars.c ? exists() : saleor({ data: { category: { id: "c1" } } })));

		const product = await proxy(req("/sk/nosic-bicyklov-thule-proride"));
		expect(product.status).toBe(200);
		expect(product.headers.get("x-maky-gate")).toBe("product:exists");

		const category = await proxy(req("/sk/stresne-boxy"));
		expect(category.status).toBe(200);
		expect(category.headers.get("x-maky-gate")).toBe("category:exists");
	});

	it("does not arm the families that were left out of the list", async () => {
		armed();
		const mock = upstream(() => saleor({ data: { collection: null } }));

		const res = await proxy(req("/sk/collections/zimna-kolekcia"));
		expect(res.headers.get("x-maky-gate")).toBe("collection:not-armed");
		// Not merely the same verdict — no lookup happened at all.
		expect(mock).toHaveBeenCalledTimes(0);
	});

	it("does not follow the Slovak rollout into another market", async () => {
		armed();
		const mock = upstream(absent);

		const res = await proxy(req("/cz/nosic-ktory-neexistuje"));
		expect(res.status).not.toBe(404);
		expect(res.headers.get("x-maky-gate")).toBe("product:not-armed");
		expect(mock).toHaveBeenCalledTimes(0);
	});
});

/**
 * Saleor down, a crawler asking: 503 and "come back later", never the page's temporarily
 * unavailable state — HTTP 200 with `noindex` — for a product that has not gone anywhere.
 * Googlebot is served the finished page (`htmlLimitedBots`), so for it that state was final.
 */
describe("a crawler asking while Saleor is down", () => {
	const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
	const CHROME =
		"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
	const asAgent = (path: string, ua: string) =>
		new NextRequest(new URL(`https://maky.store${path}`), { headers: { "user-agent": ua } });

	/** Five failed probes open the breaker. */
	async function tripBreaker() {
		upstream(() => {
			throw new Error("ECONNRESET");
		});
		for (let i = 0; i < 5; i++) await proxy(asAgent(`/sk/produkt-na-vypadok-${i}`, CHROME));
	}

	it("gets 503 with Retry-After once the breaker is open", async () => {
		arm();
		await tripBreaker();
		const res = await proxy(asAgent("/sk/strecny-nosic-ktory-existuje", GOOGLEBOT));
		expect(res.status).toBe(503);
		expect(res.headers.get("retry-after")).toBe("120");
		expect(res.headers.get("x-maky-gate")).toBe("product:unknown:unwell");
	});

	it("a visitor still gets the page, which recovers the moment Saleor does", async () => {
		arm();
		await tripBreaker();
		const res = await proxy(asAgent("/sk/strecny-nosic-ktory-existuje", CHROME));
		expect(res.status).not.toBe(503);
		expect(res.headers.get("x-maky-gate")).toBe("product:unknown");
	});

	it("one slow probe is not an outage: the crawler gets the page", async () => {
		arm();
		upstream(() => {
			throw new Error("ECONNRESET");
		});
		const res = await proxy(asAgent("/sk/strecny-nosic-ktory-existuje", GOOGLEBOT));
		expect(res.status).not.toBe(503);
		expect(res.headers.get("x-maky-gate")).toBe("product:unknown");
	});
});
