import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { parseProductContent } from "./editorjs";
import { productSubtitle } from "./product-subtitle";

const product = { name: "Nordrive", seoDescription: "  Upevnenie do fixačných bodov. Nosnosť 75 kg.  " };
const mount = "do T-drážky v streche";

function blocks(kit: string, fitting = mount, compatibility = fitting) {
	const list = (...items: string[]) => ({ type: "list", data: { items, style: "unordered" } });
	const data = [
		list(`<strong>Upevnenie:</strong> ${compatibility}`),
		list(`<strong>Upevnenie</strong> · ${fitting}`, `<strong>Kit</strong> · ${kit}`),
	];
	return parseProductContent(JSON.stringify({ blocks: data }))!.blocks;
}

describe("the visible product subtitle", () => {
	it.each(["N21036", "N21274"])("uses the roof fitting for %s and leaves metadata untouched", (kit) => {
		const original = { ...product };
		expect(productSubtitle(product, "sk-SK", blocks(kit))).toBe(`Upevnenie ${mount}. Nosnosť 75 kg.`);
		expect(product).toEqual(original);
	});

	it.each(["de-DE", "de-AT"])("uses the market language for %s", (locale) => {
		const de = { name: "Dachträger Nordrive", seoDescription: "Befestigung an Fixpunkten." };
		const groove = "in der T-Nut im Fahrzeugdach";
		expect(productSubtitle(de, locale, blocks("N21036", groove))).toBe(`Befestigung ${groove}.`);
	});

	it("keeps genuine fixed points on the same kit, and ignores unrelated or conflicting data", () => {
		for (const content of [
			blocks("N21036", "do fixačných bodov"),
			blocks("N21036", mount, "do fixačných bodov"),
			blocks("N21036", mount, "iný typ"),
			blocks("N210360"),
			blocks("N21275"),
			blocks("N21036").slice(1),
			[],
		]) {
			expect(productSubtitle(product, "sk-SK", content)).toBe(product.seoDescription.trim());
		}
	});

	it("does not invent a subtitle or rewrite a different brand, language or a corrected summary", () => {
		const content = blocks("N21274");
		const original = product.seoDescription.trim();
		expect(productSubtitle({ name: "Rack" }, "sk-SK")).toBeNull();
		expect(productSubtitle({ name: "Rack", seoDescription: " Rack " }, "sk-SK")).toBeNull();
		expect(productSubtitle({ ...product, name: "Other" }, "sk-SK", content)).toBe(original);
		expect(productSubtitle(product, "fr-FR", content)).toBe(original);
		expect(productSubtitle({ ...product, seoDescription: mount }, "sk-SK", content)).toBe(mount);
	});
});

describe("Thule L200 rail conflict", () => {
	const sku = "186003|710600|711300|CFMP-B-THU-example";
	const vehicle = "Mitsubishi L200 KK (2019–2023)";
	const lead = "Len pre štvordverové Mitsubishi L200 Double Cab.";
	const fitting = "Thule Evo Flush Rail 710600 + Thule Kit 186003";
	const item = {
		name: `Thule WingBar EVO ${vehicle} — Klasické lyžiny`,
		seoDescription: `Thule WingBar EVO pre ${vehicle}: kompletná súprava s upevnením na integrované lyžiny.`,
		variants: [{ sku }],
	};

	function details(intro = lead, parts = fitting) {
		const data = [
			{ type: "header", data: { level: 2, text: vehicle } },
			{ type: "paragraph", data: { text: `${intro} Extra copy.` } },
			{ type: "table", data: { content: [["Montáž", parts]] } },
		];
		return parseProductContent(JSON.stringify({ blocks: data }))!.blocks;
	}

	it("uses only the two approved CFM sentences and leaves the product data intact", () => {
		const before = structuredClone(item);
		expect(productSubtitle(item, "sk-SK", details())).toBe(lead);
		expect(item).toEqual(before);
	});

	it("shows only the cab restriction while an older description still asks to confirm with Thule", () => {
		const older = `${lead} Pred kúpou si nechajte v Thule potvrdiť vhodnosť kitu 186003 pre váš ročník a profil lyžín.`;
		expect(productSubtitle(item, "sk-SK", details(older))).toBe(lead);
	});

	it("never asks the shopper to confirm anything before buying, in any language", () => {
		const source = readFileSync(new URL("./product-subtitle.ts", import.meta.url), "utf8");
		const sentences = [...source.matchAll(/\bl200: "([^"]+)"/g)].map((match) => match[1]);
		expect(sentences).toHaveLength(9);
		for (const sentence of sentences) {
			expect(sentence).toContain("Double Cab");
			expect(sentence).not.toMatch(
				/186003|Thule|kúp|nákup|Kauf|buy|compr|achat|acquist|zakup|vásárl|cumpăr/i,
			);
		}
	});

	it.each(["de-DE", "de-AT"])("recognizes the localized list for %s", (locale) => {
		const de = "Nur für den viertürigen Mitsubishi L200 Double Cab.";
		const existing = "Mitsubishi L200 KK (2015–2019)";
		const translated = {
			name: `Thule SlideBar ${existing} — Offene Dachreling`,
			seoDescription: `Thule für ${existing}: Komplettset mit Befestigung an integrierter Dachreling.`,
			variants: [{ sku: sku.replace("711300", "892000") }],
		};
		const content = [
			{ html: `<p>${de}</p>` },
			{ html: `<ul><li><strong>Befestigungsart</strong> · ${fitting}</li></ul>` },
		];
		expect(productSubtitle(translated, locale, content)).toBe(de);
	});

	it("leaves other vehicles, different components and corrected summaries alone", () => {
		for (const patch of [
			{ name: item.name.replace("L200", "L300") },
			{ name: item.name.replace("Thule", "Other") },
			{ name: item.name.replace("Klasické", "Integrované") },
			{ seoDescription: item.seoDescription.replace("2019–2023", "2015–2019") },
			{ seoDescription: "Corrected summary" },
			{ variants: [] },
			{ variants: [{ sku }, { sku }] },
			{ variants: [{ sku: sku.replace("710600", "710410") }] },
			{ variants: [{ sku: sku.replace("186003", "1860030") }] },
		]) {
			const changed = { ...item, ...patch };
			expect(productSubtitle(changed, "sk-SK", details())).toBe(changed.seoDescription);
		}
	});

	it("requires the approved localized lead as the first paragraph and matching parts", () => {
		for (const content of [
			[],
			details(lead, "Other kit"),
			details(lead.replace("štvordverové", "dvojdverové")),
			details(`<b>${lead}</b>`),
			[{ html: "<p>Other paragraph</p>" }, ...details()],
		]) {
			expect(productSubtitle(item, "sk-SK", content)).toBe(item.seoDescription);
		}
		expect(productSubtitle(item, "de-DE", details())).toBe(item.seoDescription);
	});
});

describe("Thule vehicle-specific fitting and system load", () => {
	const raised = "Klasické lyžiny";
	const summary = "kompletná súprava s upevnením na integrované lyžiny";
	const flush = "Návod Thule vyžaduje integrované lyžiny.";
	const raisedFlush = "Návod Thule vyžaduje zvýšené integrované lyžiny.";
	const intro = (text: string) => [{ html: `<p>${text} More details.</p>` }];

	it.each([
		["Dacia Duster HM (2022–2024)", "186143", "721200|721200", flush, "60"],
		["Lynk & Co 01 (2024–)", "186150", "711200", raisedFlush, "75"],
		["SEAT Arona KJ7 (2018–2021)", "186078", "721220|721220", flush, "75"],
		["Cupra Formentor KM7 (2024–)", "186078", "721320|721220", flush, "75"],
	])("keeps the approved introduction for %s", (model, kit, bars, rails, load) => {
		const [series, foot] = bars.includes("|") ? ["Edge", "720600"] : ["Evo", "710600"];
		const item = {
			name: `Thule ${model} — ${raised}`,
			seoDescription: `Thule pre ${model}: ${summary}, nosnosť priečnikov 100 kg.`,
			variants: [{ sku: `${kit}|${foot}|${bars}|CFMP-B-THU-example` }],
		};
		const mount = `Thule ${series} Flush Rail ${foot} + Thule Kit ${kit}.`;
		const limit = `Maximálna nosnosť celej zostavy je ${load} kg.`;
		const lead = `${mount} ${rails} ${limit}`;
		expect(productSubtitle(item, "sk-SK", intro(lead))).toBe(lead);
		for (const other of [
			lead.replace(foot, "710410"),
			lead.replace(kit, "186999"),
			lead.replace(rails, rails === flush ? raisedFlush : flush),
			lead.replace(`${load} kg`, "100 kg"),
			lead.replace(limit, ""),
			`<em>${lead}</em>`,
		]) {
			expect(productSubtitle(item, "sk-SK", intro(other))).toBe(item.seoDescription);
		}
	});

	it.each(["en-US", "en-CA"])("uses the Pilot exception for %s", (locale) => {
		const model = "Honda Pilot YG1/2 (2026–)";
		const item = {
			name: `Thule ${model} — Raised rails`,
			seoDescription: `Thule for ${model}: complete kit with mounting onto flush rails, crossbar load capacity 100 kg.`,
			variants: [{ sku: "186204|710600|711400|CFMP-B-THU-example" }],
		};
		const lead =
			"Thule Evo Flush Rail 710600 + Thule Kit 186204. The Thule instructions specify roof rails on the fourth-generation Honda Pilot. The maximum load for the complete system is 75 kg.";
		expect(productSubtitle(item, locale, intro(lead))).toBe(lead);
		const different = { ...item, variants: [{ sku: "186204|710600|712300|CFMP-B-THU-example" }] };
		expect(productSubtitle(different, locale, intro(lead))).toBe(item.seoDescription);
	});
});
