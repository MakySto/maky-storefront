import { describe, expect, it } from "vitest";
import { groupByCategory, interleave, pickAcrossBrands, productFamily } from "./featured-groups";

type Item = { name: string; brand: string };
const item = (brand: string, name: string): Item => ({ brand, name });
const names = (items: readonly Item[]) => items.map((i) => i.name);
const pick = (items: Item[], limit = 5) =>
	pickAcrossBrands(
		items,
		(i) => i.brand,
		(i) => i.name,
		limit,
	);

describe("interleave", () => {
	it("takes the first of each list, then the second of each, up to the limit", () => {
		expect(interleave([["a1", "a2", "a3"], ["b1"], ["c1", "c2"]], 5)).toEqual(["a1", "b1", "c1", "a2", "c2"]);
	});

	it("stops when every list is used up", () => {
		expect(interleave([["a1"], [], ["c1"]], 10)).toEqual(["a1", "c1"]);
		expect(interleave([], 10)).toEqual([]);
	});
});

describe("productFamily", () => {
	it("puts every size and colour of one model in one family", () => {
		const family = productFamily("Strešný box Thule Motion 3 - XL - Titan Glossy");
		expect(productFamily("Strešný box Thule Motion 3 - XXL - Black Glossy")).toBe(family);
		expect(productFamily("Strešný box Thule Force XT L")).not.toBe(family);
	});
});

describe("pickAcrossBrands", () => {
	it("lets the makers take turns, each with its first product, in the order they first appear", () => {
		const shelf = [
			item("thule", "Nosič bicyklov Thule Epos 3"),
			item("thule", "Nosič bicyklov Thule VeloSpace XT 3"),
			item("pro-user", "Nosič bicyklov Pro-USER Diamant FG3"),
			item("peruzzo", "Nosič bicyklov Peruzzo Pure Instinct 2"),
			item("thule", "Nosič bicyklov Thule EasyFold XT 2"),
		];
		expect(names(pick(shelf, 4))).toEqual([
			"Nosič bicyklov Thule Epos 3",
			"Nosič bicyklov Pro-USER Diamant FG3",
			"Nosič bicyklov Peruzzo Pure Instinct 2",
			"Nosič bicyklov Thule VeloSpace XT 3",
		]);
	});

	it("shows each model once, never a second size of it", () => {
		const shelf = [
			item("thule", "Strešný box Thule Motion 3 - XXL - Titan Glossy"),
			item("thule", "Strešný box Thule Motion 3 - XXL - Black Glossy"),
			item("thule", "Strešný box Thule Motion 3 - XL - Titan Glossy"),
			item("thule", "Strešný box Thule Vector M - Black"),
			item("menabo", "Strešný box Menabo Diamond 500"),
		];
		expect(names(pick(shelf, 5))).toEqual([
			"Strešný box Thule Motion 3 - XXL - Titan Glossy",
			"Strešný box Menabo Diamond 500",
			"Strešný box Thule Vector M - Black",
		]);
	});

	it("keeps a hyphenated model name whole", () => {
		const shelf = [
			item("snowdrive", "Snehové reťaze SnowDrive Pilot-Pro XL 245/45 R18"),
			item("snowdrive", "Snehové reťaze SnowDrive Pilot-Pro s čelnou montážou"),
			item("snowdrive", "Snehové reťaze SnowDrive Pilot-Pro XL 255/40 R19"),
		];
		expect(pick(shelf)).toHaveLength(2);
		expect(pick([])).toEqual([]);
	});
});

describe("groupByCategory", () => {
	it("makes one tab per category, in the order the products first name them", () => {
		const boxes = { id: "c1", name: "Strešné boxy" };
		const bikes = { id: "c2", name: "Nosiče bicyklov" };
		const tabs = groupByCategory([
			{ id: "p1", category: boxes },
			{ id: "p2", category: bikes },
			{ id: "p3", category: boxes },
			{ id: "p4", category: null },
		]);
		expect(tabs.map((t) => [t.id, t.name, t.products.map((p) => p.id)])).toEqual([
			["c1", "Strešné boxy", ["p1", "p3"]],
			["c2", "Nosiče bicyklov", ["p2"]],
		]);
	});
});
