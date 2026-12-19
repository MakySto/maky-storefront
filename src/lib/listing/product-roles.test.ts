import { describe, expect, it } from "vitest";
import { ACCESSORY_PRODUCT_TYPE_SLUG } from "@/config/categories";
import { NO_PRODUCTS_SENTINEL_ID } from "@/lib/fitment/plp-vehicle-filter";
import { correctedProductGroups, listingGroupFilter, firstBrandChoices } from "./product-roles";

const carrier = (id: string, slug: string, type = "bike-carrier") => ({
	id,
	slug,
	productType: { slug: type },
	category: { slug: "nosice-bicyklov-na-strechu" },
});
const adapter = carrier("adapter", "adapter-pre-nosice-bicykla-pureinstinct-na-stvorhranne-tyce-pz-859");
const base = carrier("base", "gp-peruzzo-platforma-saturn-na-tazne-zariadenie-pz-gp019");
const complete = carrier("full", "gp-peruzzo-nosic-2-bicyklov-pz-gp019-pz-gp020");
const extra = carrier("row", "gp-prislusenstvo-ku-nosicu-lyzi-pz-gp1001", "ski-carrier");

describe("recommended order from the whole category", () => {
	it("postpones the adapter and the platform alone but keeps the complete carrier and respects both groups' order", () => {
		const part = carrier("mount", "parts", ACCESSORY_PRODUCT_TYPE_SLUG);
		const products = [adapter, complete, part, base, carrier("epos", "epos")];
		expect(correctedProductGroups(products, products.length)).toEqual({
			main: ["full", "epos"],
			accessories: ["adapter", "mount", "base"],
		});
	});
	it("keeps the ski carrier and separates its extension", () => {
		const ski = carrier("ski", "gp-nosic-lyzi-na-nosic-bicyklov-pz-gp1000", "ski-carrier");
		expect(correctedProductGroups([extra, ski], 2)).toEqual({ main: ["ski"], accessories: ["row"] });
	});
	it.each([
		"prislusenstvo-k-stresnym-boxom",
		"nahradne-diely-k-nosicom-bicyklov",
		"montazne-kity-stresnych-nosicov",
	])("respects the exact accessory shelf %s in any locale", (slug) => {
		const item = { ...carrier("part", "a"), category: { slug } };
		expect(correctedProductGroups([item, complete], 2)).toEqual({ main: ["full"], accessories: ["part"] });
	});
	it("uses no special filters after upstream corrections or when every item has the same accessory type", () => {
		const updated = { ...adapter, productType: { slug: ACCESSORY_PRODUCT_TYPE_SLUG } };
		expect(correctedProductGroups([updated, complete], 2)).toBeUndefined();
		expect(
			correctedProductGroups([carrier("chain", "snow", ACCESSORY_PRODUCT_TYPE_SLUG)], 1),
		).toBeUndefined();
	});
	it("never infers from partial SKU matches, descriptions or prices", () => {
		const other = { ...complete, name: "Adaptér", price: 0, slug: adapter.slug + "-set" };
		expect(correctedProductGroups([other], 1)).toBeUndefined();
		expect(correctedProductGroups([{ ...extra, productType: { slug: "another-type" } }], 1)).toBeUndefined();
	});
	it("refuses partial, duplicated, empty and uncounted snapshots", () => {
		expect(correctedProductGroups([adapter], 2)).toBeUndefined();
		expect(correctedProductGroups([adapter, adapter], 2)).toBeUndefined();
		expect(correctedProductGroups([], 0)).toBeUndefined();
		expect(correctedProductGroups([adapter], null)).toBeUndefined();
	});
	it("keeps type-based paging, price and vehicle ids when no correction is needed", () => {
		const filter = { ids: ["a"], price: { gte: 30 } };
		expect(listingGroupFilter(filter, ["boxes"])).toEqual({ ...filter, productTypes: ["boxes"] });
	});
	it("intersects ids with the selected fitment and preserves the other filters", () => {
		const filter = {
			ids: ["b", "a"],
			attributes: [{ slug: "manufacturer", values: ["thule"] }],
			price: { lte: 200 },
		};
		expect(listingGroupFilter(filter, ["t"], ["c", "b"])).toEqual({ ...filter, ids: ["b"] });
		expect(filter.ids).toEqual(["b", "a"]);
	});
	it("never passes Saleor an empty ID filter, which would expose every item", () => {
		expect(listingGroupFilter({ ids: ["a"] }, ["t"], ["b"]).ids).toEqual([NO_PRODUCTS_SENTINEL_ID]);
		expect(listingGroupFilter(undefined, ["t"], []).ids).toEqual([NO_PRODUCTS_SENTINEL_ID]);
	});
});

describe("maker choice on the first recommended page", () => {
	it("offers up to four different brands then resumes catalogue order, without promoting an accessory", () => {
		const cards = [
			"Amos",
			"AMOS",
			"Amos",
			"Peruzzo",
			"Green Valley",
			"Thule",
			"Pro-USER",
			"Yakima",
			"Other",
		].map((brand, id) => ({ id: String(id), brand }));
		expect(firstBrandChoices(cards, ["7", "8"]).map((p) => p.id)).toEqual([
			"0",
			"3",
			"4",
			"5",
			"1",
			"2",
			"6",
			"7",
			"8",
		]);
		expect(cards[1].id).toBe("1");
	});
	it("keeps a short main group entirely above the accessories", () => {
		const cards = ["Amos", "Amos", "Thule", "Menabo"].map((brand, id) => ({ id: String(id), brand }));
		expect(firstBrandChoices(cards, ["2", "3"])).toEqual(cards);
	});
	it("does not demote the first item if it has no brand", () => {
		const cards = [
			{ id: "1", brand: null },
			{ id: "2", brand: "A" },
			{ id: "3", brand: "A" },
		];
		expect(firstBrandChoices(cards, [])).toEqual(cards);
	});
});
