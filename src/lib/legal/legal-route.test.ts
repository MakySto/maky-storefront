import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CHANNEL_MAP } from "@/lib/channel-map";
import { LEGAL_BODY_NAMES, LEGAL_LOCALES, legalLocaleFor, marketsWithLegalCopy } from "./locale";
import { UNCOVERED_CHANNEL, mockUncoveredMarket, restoreChannelMap } from "./uncovered-market.testkit";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const source = (rel: string) => readFileSync(join(root, rel), "utf8");

/** Every bilingual legal page, by the module that holds its copy. */
const CONTENT = [
	"kontakt",
	"doprava-a-platba",
	"reklamacie-a-vratenie",
	"odstupenie-od-zmluvy",
	"obchodne-podmienky",
	"ochrana-osobnych-udajov",
	"cookies",
];

afterEach(() => restoreChannelMap());

describe("which markets have approved legal copy", () => {
	it("maps only markets a human has signed off, not every channel with a locale", () => {
		expect(marketsWithLegalCopy()).toEqual([
			"sk",
			"cz",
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
		// Every one of the twelve, positively. The list above is order-sensitive and would
		// catch a market dropped from the middle; this catches the whole thing being
		// replaced by something that merely has the right length.
		for (const market of Object.keys(CHANNEL_MAP)) {
			expect(marketsWithLegalCopy(), market).toContain(market);
		}
		// Every configured channel now has approved copy — English was the last pair. The
		// gap this line used to assert (more channels than copy) has closed, and the
		// assertion it protected moved to `uncovered-market.testkit.ts`: the check is now
		// that a market ABSENT from the map still 404s, tested on a synthetic market
		// rather than on whichever real one happened to be untranslated.
		expect(marketsWithLegalCopy()).toHaveLength(Object.keys(CHANNEL_MAP).length);
	});

	it("resolves the Saleor slug, which is what the route params carry", () => {
		expect(legalLocaleFor("sk-eur")).toBe("sk");
		expect(legalLocaleFor("cz-czk")).toBe("cs");
	});

	it("gives Germany and Austria separate legal copy, not one shared German entry", () => {
		// Same language, different law. Austria calls a withdrawal a Rücktritt, runs
		// cookie consent off § 165(3) TKG 2021 rather than § 25 TDDDG, and has its own
		// data-protection authority. Collapsing these into one entry would push those
		// differences into a `channel` branch inside the bodies, where no type and no
		// test can reach them.
		expect(legalLocaleFor("de-eur")).toBe("de");
		expect(legalLocaleFor("at-eur")).toBe("deAt");
		expect(legalLocaleFor("de-eur")).not.toBe(legalLocaleFor("at-eur"));
	});

	it("gives Poland and Hungary their own copy, sharing no body with each other", () => {
		// Different languages, different national law, and — unlike de/deAt — not one
		// syllable of shared prose. They share the company, not the text.
		expect(legalLocaleFor("pl-pln")).toBe("pl");
		expect(legalLocaleFor("hu-huf")).toBe("hu");
		expect(legalLocaleFor("pl-pln")).not.toBe(legalLocaleFor("hu-huf"));
	});

	it("returns null for a channel that is not a market at all", () => {
		// One of the two failure modes: the channel is not in `REVERSE_MAP`, so there is no
		// market to look up. `gb-gbp` is deliberately plausible — it was a real channel until
		// the en-GB market was removed on 2026-07-20 — because a stale link or an old sitemap
		// entry is how this is actually reached, not by someone typing `../etc/passwd`.
		expect(legalLocaleFor("gb-gbp")).toBeNull();
		expect(legalLocaleFor("")).toBeNull();
		expect(legalLocaleFor("../etc/passwd")).toBeNull();
	});

	it("returns null for a real channel that has no approved copy", async () => {
		// The other failure mode, and the one that used to be tested by borrowing whichever
		// market was untranslated that month. `us-usd` and `ca-cad` were the last two, so
		// this now uses a synthetic market instead — see `uncovered-market.testkit.ts` for
		// why the alternatives (empty the list, point it at a covered market, add a fake to
		// the real `CHANNEL_MAP`) are all worse.
		//
		// The distinction from the case above is not cosmetic: this channel RESOLVES to a
		// market, gets past `REVERSE_MAP`, and is stopped by `APPROVED_COPY` alone. Deleting
		// the second lookup would leave that branch untested.
		mockUncoveredMarket();
		const { legalLocaleFor: freshly, marketsWithLegalCopy: freshList } = await import("./locale");
		expect(freshly(UNCOVERED_CHANNEL)).toBeNull();
		// ...and it is genuinely a known channel, or the test would be re-running the case
		// above under a longer name.
		const { REVERSE_MAP } = await import("@/lib/channel-map");
		expect(REVERSE_MAP[UNCOVERED_CHANNEL]).toBe("zz");
		expect(freshList()).not.toContain("zz");
	});
});

describe("every legal page exists in every approved language", () => {
	for (const page of CONTENT) {
		it(`${page} exports a body per language`, () => {
			const src = source(`src/ui/content/legal/${page}.tsx`);
			// One export per entry in LEGAL_LOCALES: `Sk` and `Cs`. A page that gained a
			// language in the map but not a body would 500 at request time, because the
			// factory indexes `copy[locale]` — this is what catches that at build time.
			for (const locale of LEGAL_LOCALES) {
				const name = LEGAL_BODY_NAMES[locale];
				expect(src, `${page} is missing the ${name} body`).toMatch(new RegExp(`export function ${name}\\b`));
			}
		});

		it(`${page} routes internal links through marketHref, not a hardcoded market`, () => {
			const src = source(`src/ui/content/legal/${page}.tsx`);
			// `href="/sk/..."` in a Czech body would silently send the reader to the Slovak
			// page. Nothing else in the stack would notice. The delivered German copy
			// arrived with `/de/...` and `/at/...` written out, and the Polish and Hungarian
			// documents likewise print `/pl/...` and `/hu/...` as their reference URLs — as do
			// the Spanish and Romanian ones with `/es/...` and `/ro/...` — so every approved
			// market belongs in this pattern.
			expect(src).not.toMatch(/href="\/(sk|cz|de|at|pl|hu|it|fr|es|ro)\//);
		});
	}
});

describe("the <h1> and the <title> may differ, and only where the copy says so", () => {
	const ROUTES = [
		"src/app/[channel]/(main)/kontakt/page.tsx",
		"src/app/[channel]/(main)/doprava-a-platba/page.tsx",
		"src/app/[channel]/(main)/reklamacie-a-vratenie/page.tsx",
		"src/app/[channel]/(main)/obchodne-podmienky/page.tsx",
		"src/app/[channel]/(main)/ochrana-osobnych-udajov/page.tsx",
		"src/app/[channel]/(main)/cookies/page.tsx",
		"src/app/[channel]/(main)/odstupenie-od-zmluvy/page.tsx",
	];

	it("leaves sk, cs, de and at with a single string, so their output cannot move", () => {
		// `heading` is optional and the factory falls back to `title`. The four markets
		// that shipped before it existed must therefore not acquire one: if they did, the
		// fallback would stop being what renders their <h1>, and this change would no
		// longer be output-neutral for them.
		for (const rel of ROUTES) {
			const src = source(rel);
			for (const locale of ["sk", "cs", "de", "deAt"]) {
				// One locale's object literal. The indent is captured and back-referenced so
				// the match stops at THAT entry's closing brace: the seven page routes nest
				// their locales one level deeper (inside `copy:`) than the withdrawal route
				// nests them inside `META`, and a fixed indent silently ran past the end of
				// the block into the next locale.
				const block = new RegExp(`\\n(\\t+)${locale}: \\{[\\s\\S]*?\\n\\1\\},`).exec(src)?.[0] ?? "";
				expect(block, `${rel} has no ${locale} entry to check`).not.toBe("");
				expect(block, `${rel} gave ${locale} a heading`).not.toMatch(/\bheading:/);
			}
		}
	});

	it("gives a heading only where the delivered h1 really differs from the title", () => {
		// The subject here is the (page, locale) pair, not the page. It began as a per-page
		// check because under PL/HU the two happened to coincide — Polish and Hungarian
		// shipping, Polish terms and both withdrawal pages carried a market qualifier or a
		// longer phrase in the tab, and kontakt and cookies were one string in every
		// language then approved. Italian and French broke that coincidence: their delivered
		// copy distinguishes `Contatti` / `Contatti e assistenza` and `Cookies et
		// préférences` / `Cookies et préférences de confidentialité`. Asserting per page
		// would now mean either deleting the guard or refusing the delivered copy, so it
		// asserts per locale entry instead — which is what it always meant.
		const headingOf = (rel: string, locale: string) => {
			const block = new RegExp(`\\n(\\t+)${locale}: \\{[\\s\\S]*?\\n\\1\\},`).exec(source(rel))?.[0] ?? "";
			expect(block, `${rel} has no ${locale} entry`).not.toBe("");
			return /\bheading: "([^"]+)"/.exec(block)?.[1] ?? null;
		};

		const shipping = "src/app/[channel]/(main)/doprava-a-platba/page.tsx";
		expect(headingOf(shipping, "pl")).toBe("Dostawa i płatności");
		expect(headingOf(shipping, "hu")).toBe("Szállítás és fizetés");
		expect(source(shipping)).toContain('title: "Dostawa i płatności – Polska"');
		expect(headingOf(shipping, "it")).toBe("Spedizione e pagamento");
		expect(headingOf(shipping, "fr")).toBe("Livraison et paiement");

		const terms = "src/app/[channel]/(main)/obchodne-podmienky/page.tsx";
		expect(headingOf(terms, "pl")).toBe("Regulamin sklepu");
		// Italian and French terms ARE one string, so they must not invent a second.
		expect(headingOf(terms, "it")).toBeNull();
		expect(headingOf(terms, "fr")).toBeNull();

		const withdrawal = "src/app/[channel]/(main)/odstupenie-od-zmluvy/page.tsx";
		expect(headingOf(withdrawal, "pl")).toBe("Odstąpienie od umowy");
		expect(headingOf(withdrawal, "hu")).toBe("Elállási jog");
		expect(headingOf(withdrawal, "it")).toBe("Diritto di recesso");
		expect(headingOf(withdrawal, "fr")).toBe("Droit de rétractation");

		// Locales where the two are the same must NOT invent a third wording.
		for (const rel of [
			"src/app/[channel]/(main)/kontakt/page.tsx",
			"src/app/[channel]/(main)/cookies/page.tsx",
		]) {
			for (const locale of ["pl", "hu"]) {
				expect(headingOf(rel, locale), `${rel} gave ${locale} a heading`).toBeNull();
			}
		}
		expect(headingOf("src/app/[channel]/(main)/kontakt/page.tsx", "it")).toBe("Contatti");
		expect(headingOf("src/app/[channel]/(main)/cookies/page.tsx", "fr")).toBe("Cookies et préférences");

		expect(headingOf("src/app/[channel]/(main)/ochrana-osobnych-udajov/page.tsx", "it")).toBeNull();
		expect(headingOf("src/app/[channel]/(main)/ochrana-osobnych-udajov/page.tsx", "fr")).toBeNull();
	});

	it("renders the h1 from heading and keeps the title for SEO", () => {
		const factory = source("src/lib/legal/legal-route.tsx").replace(/\s+/g, " ");
		expect(factory).toContain("<LegalPage title={resolved.heading ?? resolved.title}>");
		expect(factory).toContain("title: formatPageTitle(resolved.title)");

		// The withdrawal page builds its own LegalPage and must follow the same rule.
		const withdrawal = source("src/app/[channel]/(main)/odstupenie-od-zmluvy/page.tsx").replace(/\s+/g, " ");
		expect(withdrawal).toContain("<LegalPage title={META[locale].heading ?? META[locale].title}>");
		expect(withdrawal).toContain("title: formatPageTitle(meta.title)");
	});
});

describe("the online withdrawal function is locked to the market its contract names", () => {
	it("requires the SK locale as well as the operational interlock", async () => {
		// The contract pins `market: "SK"` / `locale: "sk"` as literal types, so Payload
		// rejects a notice from any other market. Offering a Czech customer a button that
		// cannot produce a record is the exact outcome the feature exists to prevent.
		const { servesOnlineFunction } = await import("@/lib/withdrawal/servable");
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("WITHDRAWAL_BACKEND_LIVE", "true");
		vi.stubEnv("WITHDRAWAL_EXPERIENCE", "returns-v3");
		vi.stubEnv("WITHDRAWAL_ATTEMPTS_DIR", "/tmp");
		vi.stubEnv("PAYLOAD_CMS_URL", "https://cms.example.test");
		vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_ID", "id");
		vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_SECRET", "secret");
		vi.stubEnv("MAKY_FORMS_HMAC_SECRET", "secret");
		expect(servesOnlineFunction("sk-eur")).toBe(true);
		for (const channel of ["cz-czk", "at-eur", "pl-pln", "us-usd"]) {
			expect(servesOnlineFunction(channel)).toBe(false);
		}
		vi.stubEnv("WITHDRAWAL_BACKEND_LIVE", "1");
		expect(servesOnlineFunction("sk-eur")).toBe(false);
		// The contract before `returns-v3` states a collection nobody chose. It is not a way in any more.
		vi.stubEnv("WITHDRAWAL_BACKEND_LIVE", "true");
		vi.stubEnv("WITHDRAWAL_EXPERIENCE", "returns-v2");
		expect(servesOnlineFunction("sk-eur")).toBe(false);
		vi.unstubAllEnvs();

		const page = source("src/app/[channel]/(main)/odstupenie-od-zmluvy/page.tsx").replace(/\s+/g, " ");
		expect(page).toContain("servesOnlineFunction(channel)");
	});

	it("still serves the PAGE to every market with approved copy", () => {
		const page = source("src/app/[channel]/(main)/odstupenie-od-zmluvy/page.tsx").replace(/\s+/g, " ");
		// The gate suppresses the form. Suppressing the page would pull a statutory
		// disclosure off a live market, and under cacheComponents a page-level notFound()
		// is not even a 404 — it is HTTP 200 serving the English not-found page.
		expect(page).toContain("const locale = legalLocaleFor(channel); if (!locale) notFound();");
		expect(page).not.toMatch(/if \(!formServable\) notFound\(\)/);
	});
});

/**
 * hreflang on the static legal pages.
 *
 * These seven pages are the clearest translation cluster the site has — the same page,
 * approved in every market's own language — and they were the only cluster with no
 * language annotation at all. The helper existed and the homepage used it; the legal
 * routes set a canonical and stopped there.
 *
 * The live-market set is read from the environment per call, so each case re-imports.
 */
describe("legalRoute — language alternates", () => {
	async function metadataFor(liveMarkets: string, channel: string) {
		vi.resetModules();
		vi.stubEnv("MAKY_LIVE_MARKETS", liveMarkets);
		vi.stubEnv("MAKY_INDEXABLE_MARKETS", liveMarkets);
		const { legalRoute } = await import("./legal-route");
		const route = legalRoute({
			path: "/kontakt",
			copy: Object.fromEntries(
				LEGAL_LOCALES.map((locale) => [
					locale,
					{ title: `Title ${locale}`, description: `Description ${locale}`, Body: () => null },
				]),
			) as never,
		});
		return route.generateMetadata({ params: Promise.resolve({ channel }) });
	}

	afterEach(() => vi.unstubAllEnvs());

	it("emits nothing while only one market is live", async () => {
		const meta = await metadataFor("sk", "sk-eur");
		expect(meta.alternates?.languages).toBeUndefined();
		// …and the canonical is untouched, still relative
		expect(meta.alternates?.canonical).toBe("/sk/kontakt");
	});

	it("annotates every live market once there are two", async () => {
		const meta = await metadataFor("sk,cz,de", "sk-eur");
		const languages = meta.alternates?.languages as Record<string, string>;
		// Absolute, as hreflang requires — the base comes from the storefront URL, which
		// differs between a test run and production, so the shape is what is asserted.
		expect(Object.keys(languages).sort()).toEqual(["cs-CZ", "de-DE", "sk-SK", "x-default"]);
		expect(languages["sk-SK"]).toMatch(/^https?:\/\/[^/]+\/sk\/kontakt$/);
		expect(languages["cs-CZ"]).toMatch(/^https?:\/\/[^/]+\/cz\/kontakt$/);
		expect(languages["de-DE"]).toMatch(/^https?:\/\/[^/]+\/de\/kontakt$/);
		expect(languages["x-default"]).toBe(languages["sk-SK"]);
	});

	it("is reciprocal — every market in the cluster names the same set", async () => {
		const fromSk = await metadataFor("sk,cz,de", "sk-eur");
		const fromDe = await metadataFor("sk,cz,de", "de-eur");
		expect(fromDe.alternates?.languages).toEqual(fromSk.alternates?.languages);
	});

	it("carries the market's Open Graph fields and its own og:url", async () => {
		// Setting `openGraph` replaces the layout's whole object, so the shared fields must
		// come along — and og:url is the canonical, relative like it.
		const meta = await metadataFor("sk,de", "de-eur");
		expect(meta.openGraph).toMatchObject({
			type: "website",
			siteName: "MAKY.STORE",
			locale: "de_DE",
			url: "/de/kontakt",
			images: [{ url: "/opengraph-image.png", width: 1200, height: 630 }],
		});
	});

	it("still 404s a market with no approved copy, with no canonical to nominate", async () => {
		vi.resetModules();
		vi.stubEnv("MAKY_LIVE_MARKETS", "sk,cz");
		vi.stubEnv("MAKY_INDEXABLE_MARKETS", "sk,cz");
		const { legalRoute } = await import("./legal-route");
		const route = legalRoute({ path: "/kontakt", copy: {} as never });
		const meta = await route.generateMetadata({ params: Promise.resolve({ channel: "sk-eur" }) });
		expect(meta.robots).toEqual({ index: false, follow: false });
		expect(meta.alternates).toBeUndefined();
	});
});
