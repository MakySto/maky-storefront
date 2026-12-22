import { describe, expect, it } from "vitest";

import type { BodyType, FitmentApplication } from "@/lib/fitment/contract";
import {
	builtIn,
	generationChoices,
	generationTitle,
	modelFacts,
	neighboursOf,
	yearsBuilt,
} from "./generation-choice";
import type { CatalogNode } from "./tree";

const node = (name: string): CatalogNode => ({
	vehicleId: name,
	kind: "generation",
	name,
	urlPath: `/stresne-nosice/audi/a6-avant/${name.toLowerCase()}`,
	parentId: "a6-avant",
	page: null,
});
const generation = (id: string, from: number, to: number | null, ...bodyTypes: BodyType[]) => ({
	id,
	name: id,
	modelId: "a6-avant",
	productionYearFrom: from,
	productionYearTo: to,
	qualifiers: { bodyTypes },
});
const row = (roof: string, from: number, to: number | null, negative = false) =>
	({
		negative,
		qualifiers: { roofTypes: [roof] },
		window: { from: { year: from }, to: to === null ? null : { year: to } },
	}) as unknown as FitmentApplication;

// The Audi A6 Avant as the shop had it on 2026-12-21, in the order the tree gives them.
const generations = [
	generation("4B", 1998, 2005, "estate"),
	generation("4F", 2005, 2011, "estate"),
	generation("C7", 2011, 2018, "estate", "saloon"),
	generation("C8", 2018, 2025, "estate"),
	generation("FN", 2025, null, "estate"),
];
const nodes = generations.map(({ id }) => node(id));
const tree = {
	applicationsOf: new Map([
		["4B", [row("raised-rails", 1998, 2004), row("naked-roof", 1998, 2005, true)]],
		["FN", [row("flush-rails", 2025, null), row("flush-rails", 2026, null)]],
	]),
};
// As in a market that has no page for the FN yet.
const dataset = { models: [{ id: "a6-avant", makeId: "audi", name: "A6 Avant" }], generations };
const choices = generationChoices(tree, nodes, dataset, 2027, (n) => (n.name === "FN" ? null : n.urlPath));
const inYear = (year: number) => choices.filter((c) => builtIn(c, year)).map((c) => c.name);

describe("generationChoices", () => {
	it("lists the newest generation first with what tells it apart", () => {
		expect(choices.map((c) => c.name)).toEqual(["FN", "C8", "C7", "4F", "4B"]);
		expect(choices[0]).toMatchObject({ from: 2025, to: null, body: "estate", roofs: ["flush-rails"] });
		// A roof only a negative row names is not a roof we sell for, and two bodies are not one.
		expect(choices[4]!.roofs).toEqual(["raised-rails"]);
		expect(choices[2]!.body).toBeNull();
	});

	it("knows the years the shop has a set for", () => {
		expect(choices[0]!.years).toEqual([2027, 2026, 2025]);
		// Built until 2005, sold for until 2004.
		expect(choices[4]!.years[0]).toBe(2004);
		expect(choices[1]!.years).toEqual([]);
	});

	it("keeps a generation without a page in the market, without an address", () => {
		expect(choices.map((c) => c.href?.split("/").at(-1) ?? null)).toEqual([null, "c8", "c7", "4f", "4b"]);
	});
});

describe("modelFacts", () => {
	it("spans every generation, and names a body only when they share it", () => {
		expect(modelFacts(generations)).toEqual({ from: 1998, to: null, body: null });
		expect(modelFacts(generations.slice(0, 2))).toEqual({ from: 1998, to: 2011, body: "estate" });
		expect(modelFacts([])).toBeNull();
	});
});

// Names as release 3.1.0-full-20261221.2 has them: the model, the generation, and what a Slovak page calls them.
describe("a generation's name beside its model's, on a card that says the years itself", () => {
	it.each([
		["SX4 S-Cross", "JY", "SX4 S-Cross", "JY (2013 – 2021)", "SX4 S-Cross JY"],
		["SX4 S-Cross", "JY", "SX4 S-Cross", "JY (od 2021)", "SX4 S-Cross JY"],
		["Civic Hatchback", "1991-2000", "Civic Hatchback", "1991-2000", "Civic Hatchback"],
		["XLV", "2021-", "XLV", "2021-", "XLV"],
		["Wagon R+", "Wagon R+", "Wagon R+", "Wagon R+ (1998 – 2003)", "Wagon R+"],
		["E-Class Kombi", "E-Class Kombi", "Trieda E Kombi", "E-Class Kombi", "Trieda E Kombi"],
		["Ignis", "FH", "Ignis", "FH (I pre-facelift)", "Ignis FH (I pre-facelift)"],
		["300 C", "300 C (LX)", "300 C", "300 C (LX)", "300 C (LX)"],
		["6", "6GG", "6", "6GG", "6 6GG"],
	])("%s, %s", (model, name, modelLabel, label, title) => {
		const [choice] = generationChoices(
			tree,
			[{ ...node("X"), label }],
			{
				models: [{ id: "a6-avant", makeId: "audi", name: model }],
				generations: [{ ...generation("X", 2013, 2021), name }],
			},
			2027,
			() => null,
		);
		expect(generationTitle(modelLabel, choice!.name)).toBe(title);
	});
});

describe("the year", () => {
	it.each([
		[2005, ["4F", "4B"]],
		[2011, ["C7", "4F"]],
		[2018, ["C8", "C7"]],
		[2025, ["FN", "C8"]],
		[2020, ["C8"]],
		[1997, []],
	])("%i leaves every generation built in it", (year, names) => expect(inYear(year)).toEqual(names));

	it("offers every year once, newest first", () => {
		const years = yearsBuilt(choices, 2027);
		expect([years[0], years.at(-1), years.length]).toEqual([2027, 1998, 30]);
	});
});

it("names the generations a boundary year can be mistaken for", () => {
	const of = (id: string) => neighboursOf(choices, id).map(({ choice, year }) => [choice.name, year]);
	expect(of("FN")).toEqual([["C8", 2025]]);
	expect(of("C8")).toEqual([
		["FN", 2025],
		["C7", 2018],
	]);
	expect(of("nobody")).toEqual([]);
});
