import { describe, expect, it } from "vitest";

import { type FitmentApplication, type FitmentDataset } from "./contract";
import { aDeclaredProduct, aHeldProduct, anApplication, windowOf } from "./fixtures/build";
import { addressView, cardFits, pageSelection, settleView, type CardFit } from "./vehicle-page-fit";
import { applicationsForView, parseVehicleView, vehicleViewQuery, viewForSelection } from "./vehicle-view";
import { uniqueProductRefs } from "./offers";

/**
 * The vehicle page of the VW Polo 6R as CFM's release 3.1.0-full-20261219.5 has it (read 2026-12-19):
 * six applications, their windows, roofs, doors, glass roof and condition codes as in the release, the
 * products made up (8 + 8 + 8 + 6 on the naked roof, 6 + 7 on raised rails). On the live site a shopper
 * who confirmed "2012, naked roof, 3 doors" was offered all 30 naked-roof sets with a one-click add; the
 * release has 8 for that car, 22 for five doors without a glass roof and 14 for five doors with one.
 *
 * The clock is the test's own (`NOW`).
 */

const NOW = Date.parse("2026-12-19T22:00:00Z");
const GEN = "polo-6r";

function sets(prefix: string, count: number) {
	return Array.from({ length: count }, (_, i) =>
		aDeclaredProduct({
			saleorProductId: `${prefix}-${i + 1}`,
			saleorVariantId: `${prefix}-${i + 1}-v`,
			externalReference: `test:product:${prefix}-${i + 1}`,
		}),
	);
}

const NOTE = (sk: string, de: string) => ({ code: "application-note", text: { "sk-SK": sk, "de-DE": de } });

const nordrive = anApplication({
	applicationId: "nordrive-5d-no-glass",
	generationId: GEN,
	window: windowOf([2009, 9], [2017, 9]),
	qualifiers: { roofTypes: ["naked-roof"], bodyTypes: ["hatchback"], doors: [5], glassRoof: ["without"] },
	conditions: [
		{
			code: "roof-without-glass-roof",
			text: { "sk-SK": "Len pre strechu bez strešného okna.", "de-DE": "Nur für Dächer ohne Schiebedach." },
		},
		NOTE("Len pre 5-dverové vozidlá.", "Nur für Fahrzeuge mit 5 Türen."),
	],
	products: sets("nordrive", 8),
});
const menabo3 = anApplication({
	applicationId: "menabo-3d",
	generationId: GEN,
	window: windowOf([2009], [2017]),
	qualifiers: { roofTypes: ["naked-roof"], bodyTypes: ["hatchback"], doors: [3] },
	conditions: [NOTE("Len pre 3-dverové vozidlá.", "Nur für Fahrzeuge mit 3 Türen.")],
	products: sets("menabo3", 8),
});
const menabo5 = anApplication({
	applicationId: "menabo-5d",
	generationId: GEN,
	window: windowOf([2009], [2017]),
	qualifiers: { roofTypes: ["naked-roof"], bodyTypes: ["hatchback"], doors: [5] },
	conditions: [NOTE("Len pre 5-dverové vozidlá.", "Nur für Fahrzeuge mit 5 Türen.")],
	products: sets("menabo5", 8),
});
const thuleNaked = anApplication({
	applicationId: "thule-naked",
	generationId: GEN,
	window: windowOf([2010], [2014]),
	qualifiers: { roofTypes: ["naked-roof"], bodyTypes: ["hatchback"], doors: [5] },
	conditions: [NOTE("Len pre 5-dverové vozidlá.", "Nur für Fahrzeuge mit 5 Türen.")],
	products: sets("thule", 6),
});
const thuleRails = anApplication({
	applicationId: "thule-rails",
	generationId: GEN,
	window: windowOf([2010], [2014]),
	qualifiers: { roofTypes: ["raised-rails"], bodyTypes: ["hatchback"], doors: [5] },
	conditions: [NOTE("Len pre CrossPolo.", "Nur für CrossPolo.")],
	products: sets("thule-cross", 7),
});
const railsMonth = anApplication({
	applicationId: "rails-month",
	generationId: GEN,
	window: windowOf([2009, 9], [2017, 9]),
	qualifiers: { roofTypes: ["raised-rails"], bodyTypes: ["hatchback"], doors: [5] },
	conditions: [NOTE("Len pre 5-dverové vozidlá.", "Nur für Fahrzeuge mit 5 Türen.")],
	products: sets("rails", 6),
});

const APPLICATIONS = [nordrive, menabo3, menabo5, thuleNaked, railsMonth, thuleRails];

function datasetOf(applications: FitmentApplication[], over: Partial<FitmentDataset> = {}): FitmentDataset {
	return {
		schemaVersion: "3.1.0",
		datasetVersion: "polo-6r-test",
		datasetHash: "demo-no-hash-this-is-not-a-cfm-export",
		generatedAt: "2026-12-19T21:34:41.000Z",
		source: { system: "test" },
		saleorInstance: "api.example.test",
		validity: { validUntil: null, staleAfterDays: 30 },
		coverage: {
			scope: { programId: "test-roof-racks", productKinds: ["roof-rack-set"] },
			completeForMakeIds: [],
		},
		makes: [{ id: "vw", name: "Volkswagen" }],
		models: [{ id: "polo", makeId: "vw", name: "Polo" }],
		generations: [
			{
				id: GEN,
				modelId: "polo",
				name: "6R",
				productionYearFrom: 2009,
				productionYearTo: 2017,
				// As in the release: the generation lists one glass-roof value; the selector asks because the
				// applications differ in it (`variantAsked`).
				qualifiers: {
					roofTypes: ["naked-roof", "raised-rails"],
					bodyTypes: ["hatchback"],
					glassRoof: ["without"],
					doors: [3, 5],
				},
			},
		],
		applications,
		...over,
	};
}

const DATASET = datasetOf(APPLICATIONS);
const SPAN = { from: 2009, to: 2017 };

/** The page as it is computed: the address read, settled, the applications narrowed, every card judged. */
function page(search: Record<string, string>, dataset: FitmentDataset | null = DATASET) {
	const read = parseVehicleView(search, SPAN, 2026);
	const view = settleView(dataset, GEN, read);
	const applications = applicationsForView(APPLICATIONS, view);
	const offers = uniqueProductRefs(applications);
	const cards = cardFits(dataset, pageSelection(dataset, GEN, view), applications, offers, view.roof, NOW);
	const onRoof = (roof: string) =>
		applications
			.filter((a) => a.qualifiers.roofTypes?.includes(roof as never))
			.flatMap((a) => a.products.map((p) => p.saleorProductId));
	const listed = view.roof ? [...new Set(onRoof(view.roof))] : offers.map((o) => o.saleorProductId);
	const addable = listed.filter((id) => cards.get(id)?.addable);
	return { view, address: addressView(view, read), listed, addable, cards };
}

const prefixCount = (ids: string[]) =>
	ids.reduce<Record<string, number>>((count, id) => {
		const key = id.replace(/-\d+$/, "");
		count[key] = (count[key] ?? 0) + 1;
		return count;
	}, {});

describe("Polo 6R, 2012, naked roof: the three cars of the audit", () => {
	it("three doors: the 8 three-door sets, all of them addable", () => {
		const { listed, addable } = page({ year: "2012", roof: "naked-roof", doors: "3", glassRoof: "without" });
		expect(prefixCount(listed)).toEqual({ menabo3: 8 });
		expect(addable).toHaveLength(8);
	});

	it("five doors without a glass roof: 22, the Nordrive sets with their conditions", () => {
		const { listed, addable, cards } = page({
			year: "2012",
			roof: "naked-roof",
			doors: "5",
			glassRoof: "without",
		});
		expect(prefixCount(listed)).toEqual({ nordrive: 8, menabo5: 8, thule: 6 });
		expect(addable).toHaveLength(22);
		expect(cards.get("nordrive-1")?.conditions.map((c) => c.text?.["sk-SK"])).toEqual([
			"Len pre strechu bez strešného okna.",
			"Len pre 5-dverové vozidlá.",
		]);
	});

	it("five doors with a glass roof: 14, the sets made for the roof without a window are not listed", () => {
		const { listed, addable } = page({ year: "2012", roof: "naked-roof", doors: "5", glassRoof: "with" });
		expect(prefixCount(listed)).toEqual({ menabo5: 8, thule: 6 });
		expect(addable).toHaveLength(14);
	});

	it("five doors and 'Neviem' for the glass roof: the Nordrive sets are shown, not addable, and say why", () => {
		const { listed, addable, cards } = page({ year: "2012", roof: "naked-roof", doors: "5" });
		expect(listed).toHaveLength(22);
		expect(prefixCount(addable)).toEqual({ menabo5: 8, thule: 6 });
		expect(cards.get("nordrive-1")).toMatchObject({
			addable: false,
			verdict: "AMBIGUOUS",
			needsAnswers: true,
		});
	});

	it("the old address without doors: every set listed for browsing, none addable", () => {
		const { listed, addable, cards } = page({ year: "2012", roof: "naked-roof" });
		expect(listed).toHaveLength(30);
		expect(addable).toEqual([]);
		expect(cards.get("menabo3-1")?.needsAnswers).toBe(true);
	});

	it("survives the address: the selector's answers, written and read back, give the same page", () => {
		for (const [doors, glassRoof, count] of [
			[3, "without", 8],
			[5, "without", 22],
			[5, "with", 14],
		] as const) {
			const query = vehicleViewQuery(
				viewForSelection({ year: 2012, roofType: "naked-roof", doors, glassRoof }),
			);
			const read = page(Object.fromEntries(new URLSearchParams(query)));
			expect(read.addable, query).toHaveLength(count);
			expect(vehicleViewQuery(read.address), query).toBe(query);
		}
	});
});

describe("what the address does not settle stays unsettled", () => {
	it("a page that names no year names no car: nothing is addable, conditions shared by the set's rows are shown", () => {
		const { addable, cards } = page({ roof: "naked-roof", doors: "3" });
		expect(addable).toEqual([]);
		expect(cards.get("menabo3-1")).toMatchObject({ addable: false, verdict: null });
		expect(cards.get("menabo3-1")?.conditions).toHaveLength(1);
	});

	it("a year without a roof: nothing addable, and no 'complete your details' line (the roof links ask)", () => {
		const { addable, cards } = page({ year: "2012", doors: "5", glassRoof: "without" });
		expect(addable).toEqual([]);
		expect(cards.get("menabo5-1")?.needsAnswers).toBeUndefined();
	});

	it("doors this car cannot have are dropped, not obeyed: the list is the unanswered one", () => {
		const { view, listed, addable } = page({
			year: "2012",
			roof: "naked-roof",
			doors: "4",
			glassRoof: "without",
		});
		expect(view.doors).toBeUndefined();
		expect(listed).toHaveLength(30);
		expect(addable).toEqual([]);
	});

	it("the body the generation has only one of is filled in, as the garage does", () => {
		expect(page({ year: "2012", roof: "naked-roof", doors: "3" }).view.bodyType).toBe("hatchback");
	});

	it("the month on a boundary year: without it the month-precise sets carry the caveat; with it they are decided", () => {
		const without = page({ year: "2009", roof: "naked-roof", doors: "5", glassRoof: "without" });
		expect(without.cards.get("nordrive-1")).toMatchObject({
			addable: true,
			verdict: "MAY_FIT_BY_MONTH",
			monthCaveat: { kind: "from", from: "09/2009" },
		});
		const before = page({ year: "2009", month: "8", roof: "naked-roof", doors: "5", glassRoof: "without" });
		expect(before.listed.filter((id) => id.startsWith("nordrive"))).toEqual([]);
		const after = page({ year: "2009", month: "10", roof: "naked-roof", doors: "5", glassRoof: "without" });
		expect(after.cards.get("nordrive-1")).toMatchObject({ addable: true, verdict: "MANUFACTURER_FIT" });
	});

	it("a raised-rails car gets only the raised-rails sets of its doors", () => {
		const { listed, addable } = page({ year: "2012", roof: "raised-rails", doors: "5" });
		expect(prefixCount(listed)).toEqual({ rails: 6, "thule-cross": 7 });
		expect(addable).toHaveLength(13);
		expect(page({ year: "2012", roof: "raised-rails", doors: "3" }).listed).toEqual([]);
	});
});

describe("the gate is the cart's, so it fails closed where the cart does", () => {
	it("a set the source holds back is listed and not addable", () => {
		const held = anApplication({
			...menabo3,
			products: [
				aHeldProduct("known_mapping_suspect", { saleorProductId: "held-1", saleorVariantId: "held-1-v" }),
			],
		});
		const dataset = datasetOf([held]);
		const view = settleView(
			dataset,
			GEN,
			parseVehicleView({ year: "2012", roof: "naked-roof", doors: "3" }, SPAN, 2026),
		);
		const fits = cardFits(
			dataset,
			pageSelection(dataset, GEN, view),
			[held],
			uniqueProductRefs([held]),
			view.roof,
			NOW,
		);
		expect(fits.get("held-1")?.addable).toBe(false);
	});

	it("a stale dataset, or none, opens no card", () => {
		const stale = page(
			{ year: "2012", roof: "naked-roof", doors: "3" },
			datasetOf(APPLICATIONS, { generatedAt: "2026-10-01T00:00:00Z" }),
		);
		expect(stale.addable).toEqual([]);
		expect(page({ year: "2012", roof: "naked-roof", doors: "3" }, null).addable).toEqual([]);
	});

	it("the verdict is for the exact variant on the card: another variant of the set is not carried over", () => {
		const view = settleView(
			DATASET,
			GEN,
			parseVehicleView({ year: "2012", roof: "naked-roof", doors: "3" }, SPAN, 2026),
		);
		const fits = cardFits(
			DATASET,
			pageSelection(DATASET, GEN, view),
			APPLICATIONS,
			[{ saleorProductId: "menabo3-1", saleorVariantId: "some-other-variant" }],
			view.roof,
			NOW,
		);
		expect((fits.get("menabo3-1") as CardFit).addable).toBe(false);
	});
});
