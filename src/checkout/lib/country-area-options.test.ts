import { describe, expect, it } from "vitest";
import { countryAreaName, countryAreaOptions } from "./country-area-options";

/*
 * The shape Saleor 3.23.31 answers `countryAreaChoices` in: google-i18n-address groups the names by code in the order
 * of the country's own data and sorts the names of one code alphabetically, so a province with two names comes twice
 * (read off the live Canadian and Spanish checkouts, 2026-12-09).
 */
const CANADA = [
	{ raw: "AB", verbose: "Alberta" },
	{ raw: "BC", verbose: "British Columbia" },
	{ raw: "BC", verbose: "Colombie-Britannique" },
	{ raw: "MB", verbose: "Manitoba" },
	{ raw: "NS", verbose: "Nouvelle-Écosse" },
	{ raw: "NS", verbose: "Nova Scotia" },
	{ raw: "PE", verbose: "Prince Edward Island" },
	{ raw: "PE", verbose: "Île-du-Prince-Édouard" },
	{ raw: "QC", verbose: "Quebec" },
	{ raw: "QC", verbose: "Québec" },
];
const SPAIN = [
	{ raw: "VI", verbose: "Araba" },
	{ raw: "VI", verbose: "Álava" },
	{ raw: "A", verbose: "Alacant" },
	{ raw: "A", verbose: "Alicante" },
	{ raw: "B", verbose: "Barcelona" },
	{ raw: "C", verbose: "A Coruña" },
];

describe("countryAreaOptions", () => {
	it("lists a Canadian province once, by its English name, in the English-speaking market", () => {
		expect(countryAreaOptions("CA", CANADA, "en-CA")).toEqual([
			{ value: "AB", label: "Alberta" },
			{ value: "BC", label: "British Columbia" },
			{ value: "MB", label: "Manitoba" },
			{ value: "NS", label: "Nova Scotia" },
			{ value: "PE", label: "Prince Edward Island" },
			{ value: "QC", label: "Quebec" },
		]);
	});

	it("takes the French name where the shop speaks French", () => {
		const labels = countryAreaOptions("CA", CANADA, "fr-FR").map((option) => option.label);
		expect(labels).toEqual([
			"Alberta",
			"Colombie-Britannique",
			"Manitoba",
			"Nouvelle-Écosse",
			"Île-du-Prince-Édouard",
			"Québec",
		]);
	});

	it("lists a Spanish province once, by its Castilian name, whatever the shop's language", () => {
		for (const locale of ["es-ES", "fr-FR", "sk-SK"]) {
			expect(countryAreaOptions("ES", SPAIN, locale)).toEqual([
				{ value: "VI", label: "Álava" },
				{ value: "A", label: "Alicante" },
				{ value: "B", label: "Barcelona" },
				{ value: "C", label: "A Coruña" },
			]);
		}
	});

	it("leaves a country whose provinces have one name each as Saleor sends it", () => {
		const italy = [
			{ raw: "MI", verbose: "Milano" },
			{ raw: "RM", verbose: "Roma" },
		];
		expect(countryAreaOptions("IT", italy, "de-DE")).toEqual([
			{ value: "MI", label: "Milano" },
			{ value: "RM", label: "Roma" },
		]);
	});

	it("never offers a name Saleor did not send, and skips choices without a code", () => {
		const renamed = [
			{ raw: "BC", verbose: "Colombie-Britannique" },
			{ raw: "BC", verbose: "B.C." },
			{ raw: null, verbose: "Nowhere" },
		];
		expect(countryAreaOptions("CA", renamed, "en-CA")).toEqual([
			{ value: "BC", label: "Colombie-Britannique" },
		]);
		expect(countryAreaOptions("CA", null, "en-CA")).toEqual([]);
	});
});

describe("countryAreaName", () => {
	it("names the province as the list does, by code or by any of its names", () => {
		expect(countryAreaName("CA", CANADA, "BC", "en-CA")).toBe("British Columbia");
		expect(countryAreaName("CA", CANADA, "nouvelle-écosse", "en-CA")).toBe("Nova Scotia");
		expect(countryAreaName("ES", SPAIN, "a", "es-ES")).toBe("Alicante");
	});

	it("knows nothing of a province Saleor does not list", () => {
		expect(countryAreaName("CA", CANADA, "Atlantis", "en-CA")).toBeNull();
		expect(countryAreaName("CA", CANADA, " ", "en-CA")).toBeNull();
	});
});
