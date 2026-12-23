import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { marketHasRoute } from "@/lib/route-policy";
import { reviewsCopy } from "./copy";
import { WRITTEN_MARKETS } from "./market-list";
import { narrowed, NOTHING_ON, reviewsMarket } from "./markets";

describe("where ratings may exist", () => {
	afterEach(() => vi.unstubAllEnvs());

	it("lists for the proxy exactly the markets that have their texts", () => {
		const written = Object.entries(CHANNEL_MAP).flatMap(([slug, { locale }]) =>
			reviewsCopy(locale) ? [slug] : [],
		);
		expect([...WRITTEN_MARKETS].sort()).toEqual(written.sort());
	});

	it("is nowhere until the setting names a market, and never where nobody has written the texts", () => {
		vi.stubEnv("MAKY_REVIEWS_MARKETS", undefined);
		expect(reviewsMarket("sk")).toBeNull();
		vi.stubEnv("MAKY_REVIEWS_MARKETS", " sk, de ,xx");
		expect(reviewsMarket("sk")).toMatchObject({ slug: "sk", code: "SK", language: "sk", locale: "sk-SK" });
		expect(reviewsMarket("sk-eur")?.slug).toBe("sk");
		expect(reviewsMarket("de")).toBeNull();
		expect(reviewsMarket("nowhere")).toBeNull();
	});

	it("opens the public pages with the setting and keeps the pages of old letters open without it", () => {
		vi.stubEnv("MAKY_REVIEWS_MARKETS", "");
		expect(marketHasRoute("sk", "hodnotenie-obchodu")).toBe(false);
		expect(marketHasRoute("sk", "hodnotenie")).toBe(true);
		vi.stubEnv("MAKY_REVIEWS_MARKETS", "sk");
		expect(marketHasRoute("sk", "hodnotenie-obchodu")).toBe(true);
		expect(marketHasRoute("sk", "ako-overujeme-hodnotenia")).toBe(true);
		expect(marketHasRoute("de", "hodnotenie-obchodu")).toBe(false);
	});

	it("only ever switches off what the CMS has on", () => {
		vi.stubEnv("MAKY_REVIEWS_OFF", "photos,seo");
		expect(narrowed({ ...NOTHING_ON, reading: true, photos: true, seo: true })).toEqual({
			...NOTHING_ON,
			reading: true,
		});
		expect(narrowed(NOTHING_ON)).toEqual(NOTHING_ON);
	});

	it("takes down with a switch what cannot stand without it", () => {
		const all = Object.fromEntries(Object.keys(NOTHING_ON).map((name) => [name, true])) as typeof NOTHING_ON;
		expect(narrowed(all)).toEqual(all);
		expect(narrowed({ ...all, reading: false })).toMatchObject({
			...{ cards: false, parts: false, seo: false, shop: false, sorting: false },
			...{ submissions: true, editing: true, questions: true },
		});
		for (const off of ["submissions", "guests"])
			expect(narrowed({ ...all, [off]: false })).toMatchObject({ invitations: false, editing: true });
	});
});
