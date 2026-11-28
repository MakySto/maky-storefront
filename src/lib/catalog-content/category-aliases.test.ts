import { describe, expect, it } from "vitest";
import { canonicalCatalogPath } from "./category-aliases";

/**
 * Links the storefront builds point AT the market's page, never through the 301 to it.
 * `/de/dachtraeger/opel` linked its twenty models a second time as `/de/stresne-nosice/opel/…`
 * (CFM copy writes the Slovak path in every language) — 4 418 self-inflicted 301s on 2026-09-25.
 */
describe("canonicalCatalogPath", () => {
	it("spells a Slovak catalogue path the market's way", () => {
		expect(canonicalCatalogPath("de", "/stresne-nosice/opel/corsa")).toBe("/dachtraeger/opel/corsa");
		expect(canonicalCatalogPath("cz", "/stresne-nosice/skoda/octavia")).toBe("/stresni-nosice/skoda/octavia");
		expect(canonicalCatalogPath("us", "/stresne-nosice/bmw")).toBe("/roof-racks/bmw");
	});

	it("keeps a market prefix, a query and a fragment", () => {
		expect(canonicalCatalogPath("de", "/de/stresne-nosice/opel?x=1#top")).toBe(
			"/de/dachtraeger/opel?x=1#top",
		);
	});

	it("leaves Slovakia, canonical paths and everything outside the catalogue alone", () => {
		expect(canonicalCatalogPath("sk", "/stresne-nosice/opel/corsa")).toBe("/stresne-nosice/opel/corsa");
		expect(canonicalCatalogPath("de", "/dachtraeger/opel/corsa")).toBe("/dachtraeger/opel/corsa");
		expect(canonicalCatalogPath("de", "/kontakt")).toBe("/kontakt");
		expect(canonicalCatalogPath("de", "/stresne-boxy")).toBe("/stresne-boxy");
	});

	it("spells the replacement of a retired page the market's way", () => {
		expect(canonicalCatalogPath("it", "/stresne-nosice/hyundai/h-1-van/tq")).toBe(
			"/barre-portatutto/hyundai/h-1-van/a1",
		);
		expect(canonicalCatalogPath("de", "/de/stresne-nosice/subaru/legacy-kombi/bp")).toBe(
			"/de/dachtraeger/subaru/legacy-kombi/bh",
		);
	});

	it("spells a page the market still publishes under the Slovak root the market's way too", () => {
		// CFM's Czech catalogue holds Legacy Kombi BH under /stresne-nosice (no Czech text yet); the route
		// serves it at the Czech spelling, so links point there (until 2026-11-28 a hand-made list kept it Slovak).
		expect(canonicalCatalogPath("cz", "/stresne-nosice/subaru/legacy-kombi/bh")).toBe(
			"/stresni-nosice/subaru/legacy-kombi/bh",
		);
		expect(canonicalCatalogPath("it", "/it/stresne-nosice/hyundai/h-1-van/a1")).toBe(
			"/it/barre-portatutto/hyundai/h-1-van/a1",
		);
	});
});
