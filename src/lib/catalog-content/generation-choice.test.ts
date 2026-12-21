import { describe, expect, it } from "vitest";

import type { FitmentApplication } from "@/lib/fitment/contract";
import { builtIn, generationChoices, neighboursOf, newestSharedYear, yearsBuilt } from "./generation-choice";
import type { CatalogNode } from "./tree";

const node = (name: string, from: number | undefined, to: number | null): CatalogNode => ({
	vehicleId: name,
	kind: "generation",
	name,
	urlPath: `/stresne-nosice/audi/a6-avant/${name.toLowerCase()}`,
	parentId: "a6-avant",
	page: null,
	productionYearFrom: from,
	productionYearTo: to,
});
const row = (roof: string, negative = false) =>
	({ negative, qualifiers: { roofTypes: [roof] } }) as unknown as FitmentApplication;

// The Audi A6 Avant as the shop had it on 2026-12-21, in the order the tree gives them.
const nodes = [
	node("4B", 1998, 2005),
	node("4F", 2005, 2011),
	node("C7", 2011, 2018),
	node("C8", 2018, 2025),
	node("FN", 2025, null),
];
const tree = {
	applicationsOf: new Map([
		["4B", [row("raised-rails"), row("naked-roof", true)]],
		["FN", [row("flush-rails"), row("flush-rails")]],
	]),
};
const bodies = nodes.map(({ vehicleId }) => ({
	id: vehicleId,
	qualifiers: { bodyTypes: vehicleId === "C7" ? (["estate", "saloon"] as const) : (["estate"] as const) },
}));
const choices = generationChoices(tree, nodes, bodies as never, (n) => n.urlPath)!;
const inYear = (year: number) => choices.filter((c) => builtIn(c, year)).map((c) => c.name);

describe("generationChoices", () => {
	it("lists the newest generation first with what tells it apart", () => {
		expect(choices.map((c) => c.name)).toEqual(["FN", "C8", "C7", "4F", "4B"]);
		expect(choices[0]).toMatchObject({ from: 2025, to: null, body: "estate", roofs: ["flush-rails"] });
		// A roof only a negative row names is not a roof we sell for, and two bodies are not one.
		expect(choices[4]!.roofs).toEqual(["raised-rails"]);
		expect(choices[2]!.body).toBeNull();
	});

	it("gives nothing where a generation has no first year", () => {
		expect(generationChoices(tree, [...nodes, node("X", undefined, null)], [], (n) => n.urlPath)).toBeNull();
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

	it("finds the newest year two generations share", () => {
		expect(newestSharedYear(choices)).toBe(2025);
		expect(newestSharedYear([choices[0]!, choices[2]!])).toBeNull();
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
