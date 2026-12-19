import { describe, expect, it } from "vitest";
import { applyListingFilters, editListingFilters } from "./listing-filter-params";

describe("category refinements", () => {
	it("accumulates a mobile draft without navigating or discarding pagination until apply", () => {
		const current = "sort=price_asc&cursor=cursor123&direction=next";
		const brand = editListingFilters(current, { type: "brand", slug: "thule" });
		const draft = editListingFilters(brand, { type: "set", key: "price", value: "100-200" });
		expect(draft).toBe(current + "&brand=thule&price=100-200");
		expect(applyListingFilters(draft)).toBe("sort=price_asc&brand=thule&price=100-200");
		expect(editListingFilters(draft, { type: "clear" })).toBe(current);
	});

	it("keeps the active vehicle and chosen sort when clearing every refinement", () => {
		const query =
			"vehicle=1&brand=thule&volume=300-400&price=100-200&material=alu&shape=wing&colour=black&length=120&load=75&sort=newest&direction=prev&cursor=123";
		expect(applyListingFilters(editListingFilters(query, { type: "clear" }))).toBe("vehicle=1&sort=newest");
	});

	it("keeps tyre fit and other unrelated state on clear, including repeated parameters", () => {
		const query = "tyres=1&tyreSize=205-55-r17&colors=black&sizes=L&categories=chain&foo=a&foo=b";
		expect(editListingFilters(query, { type: "clear" })).toBe("tyres=1&tyreSize=205-55-r17&foo=a&foo=b");
	});

	it("toggles makers as a single list and drops the key when the last one is removed", () => {
		const next = editListingFilters("brand=thule", { type: "brand", slug: "menabo" });
		expect(next).toBe("brand=thule%2Cmenabo");
		const remaining = editListingFilters(next, { type: "brand", slug: "thule" });
		expect(remaining).toBe("brand=menabo");
		expect(editListingFilters(remaining, { type: "brand", slug: "menabo" })).toBe("");
	});

	it("replaces a single spec and allows removing it again", () => {
		const next = editListingFilters("vehicle=1&length=110", { type: "set", key: "length", value: "120" });
		expect(next).toBe("vehicle=1&length=120");
		expect(editListingFilters(next, { type: "set", key: "length", value: null })).toBe("vehicle=1");
	});

	it("cannot manufacture URL parameters or change a fit selection from a spec", () => {
		for (const key of ["vehicle", "tyreSize", "sort", "newParam"]) {
			expect(editListingFilters("vehicle=1", { type: "set", key, value: "example" })).toBe("vehicle=1");
		}
	});
});
