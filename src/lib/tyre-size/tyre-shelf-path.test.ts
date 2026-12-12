import { describe, expect, it } from "vitest";
import { categoryUrlFor } from "@/config/category-routes";
import { TYRE_SHELF_SLUG } from "@/config/tyre-shelves";
import { isTyreShelfPath } from "./tyre-shelf-path";

describe("where the header speaks of a tyre size beside a car", () => {
	it("on the snow-chain shelf and its size pages, in every market's own segment", () => {
		expect(isTyreShelfPath("/sk/snehove-retaze")).toBe(true);
		expect(isTyreShelfPath("/sk/snehove-retaze/205-55-r16")).toBe(true);
		for (const market of ["cz", "de", "pl"]) {
			expect(isTyreShelfPath(`/${market}${categoryUrlFor(market, TYRE_SHELF_SLUG)}`)).toBe(true);
		}
	});

	it("nowhere else", () => {
		for (const path of [
			"/sk",
			"/sk/stresne-nosice",
			"/sk/thule-stresne-nosice",
			"/sk/products/x",
			null,
			"",
			"/",
		]) {
			expect(isTyreShelfPath(path)).toBe(false);
		}
		// A malformed escape is not the shelf, and not an exception in the header.
		expect(isTyreShelfPath("/sk/%E0%A4%A")).toBe(false);
	});
});
