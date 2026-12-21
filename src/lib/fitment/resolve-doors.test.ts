import { describe, expect, it } from "vitest";

import { type FitmentApplication, type FitmentDataset, type VehicleSelection } from "./contract";
import { aProduct, aWindow } from "./fixtures/build";
import { intendedVehiclesFor, presentFitment } from "./intended-for";
import { resolveFitment, resolveVehicleOutcome } from "./resolve";
import { checkVehiclePages, vehiclePageOf } from "./vehicle-page-check";

/**
 * One pickup generation built with two cabs, and a set the source gives to the four-door one only
 * (Mitsubishi L200 KK, kit 186003, 2026-12-21). The list already left the set out for two doors; the
 * product page and the cart, asked about that set with the two-door car saved, said "Určené pre: <the very
 * same car>", which reads as a fit. Shape taken from CFM's export, every id made up.
 */

const NOW = Date.parse("2026-12-21T12:00:00.000Z");
const PICKUP = "gen-pickup";

const set = (id: string) =>
	aProduct({ saleorProductId: id, saleorVariantId: `${id}-v`, externalReference: `test:${id}` });

function application(
	id: string,
	years: readonly [number, number],
	qualifiers: FitmentApplication["qualifiers"],
	products: readonly string[],
): FitmentApplication {
	return {
		applicationId: id,
		generationId: PICKUP,
		window: aWindow({ from: { year: years[0] }, to: { year: years[1] }, endPrecision: "year" }),
		qualifiers: { bodyTypes: ["pickup"], ...qualifiers },
		conditions: [],
		products: products.map(set),
	};
}

const DATASET: FitmentDataset = {
	schemaVersion: "3.1.0",
	datasetVersion: "doors-1",
	datasetHash: "demo-no-hash-this-is-not-a-cfm-export",
	generatedAt: "2026-12-21T10:00:00.000Z",
	source: { system: "test" },
	saleorInstance: "api.example.test",
	validity: { validUntil: null, staleAfterDays: 30 },
	coverage: {
		scope: { programId: "test-roof-racks", productKinds: ["roof-rack-set"] },
		completeForMakeIds: [],
	},
	makes: [{ id: "make", name: "Make" }],
	models: [{ id: "model", makeId: "make", name: "Pickup" }],
	generations: [
		{
			id: PICKUP,
			modelId: "model",
			name: "Two cabs",
			productionYearFrom: 2015,
			productionYearTo: 2023,
			qualifiers: {
				roofTypes: ["fixpoint", "naked-roof", "raised-rails"],
				bodyTypes: ["pickup"],
				doors: [2, 4],
			},
		},
	],
	applications: [
		application("rails-early", [2015, 2019], { roofTypes: ["raised-rails"], doors: [4] }, ["rails-15"]),
		application("rails-late", [2019, 2023], { roofTypes: ["raised-rails"], doors: [4] }, ["rails-19"]),
		application("points", [2015, 2023], { roofTypes: ["fixpoint"] }, ["points"]),
	],
};

const car = (over: Partial<VehicleSelection> = {}): VehicleSelection => ({
	makeId: "make",
	modelId: "model",
	generationId: PICKUP,
	year: 2017,
	roofType: "raised-rails",
	bodyType: "pickup",
	...over,
});
const ask = (selection: VehicleSelection, id: string, dataset = DATASET) =>
	resolveFitment(dataset, selection, { saleorProductId: id, saleorVariantId: `${id}-v`, now: NOW });

describe("a set made for the four-door cab only", () => {
	it("two doors: NO_FIT, and it says how many doors the set is for", () => {
		const result = ask(car({ doors: 2 }), "rails-15");
		expect(result.verdict).toBe("NO_FIT");
		expect(result.reason).toBe("other-version");
		expect(result.variant?.madeFor).toEqual({ doors: [4] });
	});

	it("two doors: the page says so instead of 'made for <this car>'", () => {
		const intended = intendedVehiclesFor(DATASET, "rails-15", "rails-15-v", NOW);
		expect(intended).toHaveLength(1);
		expect(presentFitment(ask(car({ doors: 2 }), "rails-15"), intended)).toEqual({ kind: "verdict" });
	});

	it("four doors: a fit, in its own years and on its own roof only", () => {
		expect(ask(car({ doors: 4 }), "rails-15").verdict).toBe("VERIFIED_FIT");
		for (const other of [{ year: 2020 }, { year: 2014 }, { roofType: "naked-roof" as const }]) {
			const result = ask(car({ doors: 4, ...other }), "rails-15");
			expect(result.verdict).toBe("UNKNOWN");
			expect(result.reason).toBe("absent-under-partial-coverage");
		}
	});

	it("doors not answered: no fit is claimed and the doors are asked for by name", () => {
		const result = ask(car(), "rails-15");
		expect(result.verdict).toBe("AMBIGUOUS");
		expect(result.variant?.ask).toEqual(["doors"]);
	});

	it("two doors on another roof, year or generation: an absence, never a statement about the doors", () => {
		for (const other of [
			{ roofType: "naked-roof" as const },
			{ year: 2020 },
			{ generationId: "gen-another" },
		]) {
			const result = ask(car({ doors: 2, ...other }), "rails-15");
			expect(result.verdict).toBe("UNKNOWN");
			expect(result.variant).toBeUndefined();
		}
	});

	it("two doors, roof not known: still NO_FIT, no roof makes it the two-door set", () => {
		expect(ask(car({ doors: 2, roofType: undefined }), "rails-15").verdict).toBe("NO_FIT");
	});

	it("a set for both cabs fits either, answered or not", () => {
		for (const doors of [2, 4, undefined]) {
			expect(ask(car({ roofType: "fixpoint", doors }), "points").verdict).toBe("VERIFIED_FIT");
		}
	});
});

describe("doors together with a glass roof", () => {
	const both: FitmentDataset = {
		...DATASET,
		applications: [
			application("five-without", [2015, 2023], { doors: [5], glassRoof: ["without"] }, ["hatch"]),
		],
	};

	it("names only what the car misses", () => {
		expect(ask(car({ doors: 3, glassRoof: "without" }), "hatch", both).variant?.madeFor).toEqual({
			doors: [5],
		});
		expect(ask(car({ doors: 3 }), "hatch", both).variant?.madeFor).toEqual({ doors: [5] });
		expect(ask(car({ doors: 5, glassRoof: "with" }), "hatch", both).variant?.madeFor).toEqual({
			glassRoof: ["without"],
		});
	});

	it("asks for what is missing, and stays closed until it is answered", () => {
		expect(ask(car({ doors: 5 }), "hatch", both).variant?.ask).toEqual(["glassRoof"]);
		expect(ask(car(), "hatch", both).variant?.ask).toEqual(["glassRoof", "doors"]);
	});
});

describe("the vehicle page and the offer list agree with the resolver", () => {
	const listedAndAddable = (year: number, doors?: number) => {
		const view = {
			year,
			roof: "raised-rails" as const,
			brand: null,
			sort: null,
			...(doors ? { doors } : {}),
		};
		const { listed, cards } = vehiclePageOf(DATASET, PICKUP, DATASET.applications, view, NOW);
		return {
			listed: listed.map((ref) => ref.saleorProductId),
			addable: listed
				.filter((ref) => cards.get(ref.saleorProductId)?.addable)
				.map((ref) => ref.saleorProductId),
		};
	};

	it("two doors list nothing, four doors the years' own set, no answer lists without a button", () => {
		expect(listedAndAddable(2017, 2)).toEqual({ listed: [], addable: [] });
		expect(listedAndAddable(2017, 4)).toEqual({ listed: ["rails-15"], addable: ["rails-15"] });
		expect(listedAndAddable(2019, 4).addable).toEqual(["rails-15", "rails-19"]);
		expect(listedAndAddable(2023, 4).addable).toEqual(["rails-19"]);
		expect(listedAndAddable(2017)).toEqual({ listed: ["rails-15"], addable: [] });
	});

	it("the offer list rejects the set for two doors and offers it for four", () => {
		const offered = (doors: number) =>
			resolveVehicleOutcome(DATASET, car({ doors }), { now: NOW }).verified.map((o) => o.ref.saleorProductId);
		expect(offered(2)).toEqual([]);
		expect(offered(4)).toEqual(["rails-15"]);
	});

	it("every page of the generation agrees", () => {
		expect(checkVehiclePages(DATASET).failures).toEqual([]);
	});
});
