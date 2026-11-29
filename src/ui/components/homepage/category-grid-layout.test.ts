import { describe, expect, it } from "vitest";
import { tileLayout } from "./category-grid-layout";

/** The widest row's column count, read from the classes. */
const desktopColumns = (grid: string) => {
	const counts = [...grid.matchAll(/(?:^|\s)(?:(?:sm|md|lg|xl):)?grid-cols-(\d)/g)].map((m) => Number(m[1]));
	return counts[counts.length - 1];
};

describe("homepage category tiles", () => {
	it.each([2, 3, 4, 5, 6, 7])("fill a whole desktop row with %i tiles", (count) => {
		expect(desktopColumns(tileLayout(count).grid)).toBe(count);
	});

	it("put four tiles two by two below the desktop, never three and one", () => {
		expect(tileLayout(4).grid).toBe("grid-cols-2 lg:grid-cols-4");
	});

	it("turn landscape on a desktop when a few tiles share the row", () => {
		expect(tileLayout(2).tile).toContain("md:aspect-[16/9]");
		expect(tileLayout(3).tile).toContain("lg:aspect-[4/3]");
		expect(tileLayout(6).tile).toBe("aspect-[7/8]");
	});

	it("ask for a photo as wide as the tile", () => {
		expect(tileLayout(2).sizes).toContain("50vw");
		expect(tileLayout(4).sizes).toContain("25vw");
	});

	it("step the name down only with seven to a row", () => {
		expect(tileLayout(7).crowded).toBe(true);
		expect(tileLayout(6).crowded).toBe(false);
	});
});
