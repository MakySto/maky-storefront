import { describe, expect, it } from "vitest";
import { specFilterValues, specTitle, specValueLabel } from "./offer-specs";
import { vehicleSpecFilters } from "./vehicle-spec-filters";

/**
 * The parameter filters over one car's sets. What these pin is the rule that keeps a set from vanishing for want of
 * a fact: a filter exists only where every set states the fact, so choosing a value can hide a set only for having
 * another value, never for having none.
 */

type Facts = Record<string, string | number | boolean>;

const NORDRIVE_ALU: Facts = {
	barMaterial: "aluminium",
	barShape: "aero",
	barColour: "black",
	barLengthCm: 118,
	maxLoadKg: 90,
};
const NORDRIVE_STEEL: Facts = {
	barMaterial: "steel",
	barShape: "square",
	barColour: "black",
	barLengthCm: 118,
	maxLoadKg: 75,
};
const MENABO: Facts = { barColour: "silver", barLengthCm: 120 };

const factsOf = (table: Record<string, Facts | null>) => (id: string) => table[id] ?? null;

describe("which filters a car's list gets", () => {
	it("offers a fact only when every set states it and they differ", () => {
		const result = vehicleSpecFilters(
			["a", "b", "c"],
			factsOf({ a: NORDRIVE_ALU, b: NORDRIVE_STEEL, c: MENABO }),
			{},
		);
		// The Menabo set says nothing of material, shape or load: no such filter for this car.
		expect(result.filters.map((filter) => filter.key)).toEqual(["colour", "length"]);
		expect(result.active).toBe(false);
		expect(result.matching).toEqual(["a", "b", "c"]);
	});

	it("offers nothing for a fact every set has with one value, and nothing for one set", () => {
		const same = vehicleSpecFilters(["a", "b"], factsOf({ a: NORDRIVE_ALU, b: { ...NORDRIVE_ALU } }), {});
		expect(same.filters).toEqual([]);
		expect(vehicleSpecFilters(["a"], factsOf({ a: NORDRIVE_ALU }), {}).filters).toEqual([]);
	});

	it("offers nothing when one set has no facts at all", () => {
		const result = vehicleSpecFilters(
			["a", "b", "c"],
			factsOf({ a: NORDRIVE_ALU, b: NORDRIVE_STEEL, c: null }),
			{},
		);
		expect(result.filters).toEqual([]);
	});

	it("does not count a value it has no word for as a stated fact", () => {
		const odd = { ...NORDRIVE_STEEL, barMaterial: "carbon" };
		const result = vehicleSpecFilters(["a", "b"], factsOf({ a: NORDRIVE_ALU, b: odd }), {});
		expect(result.filters.map((filter) => filter.key)).not.toContain("material");
	});
});

describe("choosing a value", () => {
	const table = factsOf({ a: NORDRIVE_ALU, b: NORDRIVE_STEEL, c: { ...NORDRIVE_ALU, barLengthCm: 127 } });

	it("keeps the sets with that value and counts the others' options over what it keeps", () => {
		const result = vehicleSpecFilters(["a", "b", "c"], table, { material: "aluminium" });
		expect(result.active).toBe(true);
		expect(result.matching).toEqual(["a", "c"]);
		const material = result.filters.find((filter) => filter.key === "material")!;
		// A filter's own counts ignore its own choice, so the shopper can see what switching would give.
		expect(material.options).toEqual([
			{ value: "aluminium", count: 2, selected: true },
			{ value: "steel", count: 1, selected: false },
		]);
		const length = result.filters.find((filter) => filter.key === "length")!;
		expect(length.options.map((option) => [option.value, option.count])).toEqual([
			["118", 1],
			["127", 1],
		]);
	});

	it("ignores a value from an old link that this car's list does not have", () => {
		const result = vehicleSpecFilters(["a", "b", "c"], table, { material: "carbon", colour: "black" });
		expect(result.active).toBe(false);
		expect(result.matching).toEqual(["a", "b", "c"]);
	});

	it("orders lengths and loads by size, words by how many sets they keep", () => {
		const result = vehicleSpecFilters(["a", "b", "c"], table, {});
		expect(
			result.filters.find((filter) => filter.key === "load")!.options.map((option) => option.value),
		).toEqual(["75", "90"]);
	});
});

describe("the words of a filter are the card's words", () => {
	const t = (key: string) => `[${key}]`;

	it("reads values by the same rules the card prints them", () => {
		expect(specFilterValues(NORDRIVE_ALU)).toEqual({
			material: "aluminium",
			shape: "aero",
			colour: "black",
			length: "118",
			load: "90",
		});
		expect(specFilterValues({ maxLoadKg: 0, barLengthCm: -1, barShape: "wing" })).toEqual({ shape: "wing" });
		expect(specFilterValues(null)).toEqual({});
	});

	it("titles and values in the configurator's words", () => {
		expect(specTitle("material", t)).toBe("[propertyBarMaterial]");
		expect(specTitle("load", t)).toBe("[propertyBarLoad]");
		expect(specValueLabel("material", "aluminium", t)).toBe("[facetAluminium]");
		expect(specValueLabel("colour", "silver", t)).toBe("[facetColourSilver]");
		expect(specValueLabel("length", "118", t)).toBe("118 cm");
		expect(specValueLabel("load", "75", t)).toBe("75 kg");
		expect(specValueLabel("shape", "unknown", t)).toBeNull();
	});
});
