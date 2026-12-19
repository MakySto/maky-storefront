import { describe, expect, it } from "vitest";
import { ACCESSORY_PRODUCT_TYPE_SLUG } from "@/config/categories";
import { carrierOrder, carrierWindow } from "./carrier-order";
import { loadGroupedPage, parseGroupPosition, type ListingWindow } from "./grouped-listing";

const bikes = "nosice-bicyklov";
const priority = ["TK91759", "TKS30011", "TH944100", "TH978100", "PZ-708W"];
const edge = (sku: string, type = "bike-carrier", isAvailable: boolean | null = true) => ({
	cursor: "key-" + sku,
	node: {
		id: "p-" + sku,
		slug: "model-" + sku,
		defaultVariant: { sku },
		productType: { slug: type },
		isAvailable,
	},
});
const overview = (items: ReturnType<typeof edge>[]) => ({
	id: "category",
	name: "Nosiče bicyklov",
	slug: bikes,
	products: { totalCount: items.length, edges: items.slice(0, 100) },
	tail: { edges: items.slice(-100) },
});
const ids = (skus: string[]) => skus.map((sku) => edge(sku).node.id);
const others = Array.from({ length: 56 }, (_, i) => edge("other-" + i));
const parts = Array.from({ length: 128 }, (_, i) => edge("part-" + i, ACCESSORY_PRODUCT_TYPE_SLUG));
const input = [
	...others,
	...priority
		.slice()
		.reverse()
		.map((sku) => edge(sku)),
	...parts,
];
const ordered = carrierOrder(overview(input), bikes)!;

describe("recommended carriers", () => {
	it("promotes five actual models across pages while keeping every original cursor and all accessories", () => {
		expect(ordered.slots?.slice(0, 5).map((slot) => slot.id)).toEqual(ids(priority));
		expect(ordered.slots?.map((slot) => slot.cursor)).toEqual(input.slice(0, 61).map((e) => e.cursor));
		expect(ordered.slots?.slice(5).map((slot) => slot.id)).toEqual(others.map((e) => e.node.id));
		expect(ordered.groups.accessories).toEqual(parts.map((e) => e.node.id));
	});
	it("selects just one model per family and ignores kits, overmatching SKUs and parts", () => {
		const data = overview(
			["first", "PZ-708W-set", "TK91764", "TK91763", "TH979100", "TH978100"]
				.map((s) => edge(s))
				.concat(edge("TKS30011", ACCESSORY_PRODUCT_TYPE_SLUG)),
		);
		expect(carrierOrder(data, "nosice-bicyklov-na-tazne-zariadenie")?.slots?.map((s) => s.id)).toEqual(
			ids(["TK91763", "TH978100", "first", "PZ-708W-set", "TK91764", "TH979100"]),
		);
		expect(carrierOrder(data, "nosice-bicyklov-na-strechu")?.slots).toBeUndefined();
	});
	it("promotes only the first available alternative and keeps unavailable models in the ordinary list", () => {
		const data = overview([
			edge("first"),
			edge("TK91759", "bike-carrier", false),
			edge("TK91764"),
			edge("TH978100", "bike-carrier", false),
			edge("TH979100", "bike-carrier", null),
			edge("TKS30011", "bike-carrier", null),
			edge("TKS30012"),
			edge("TK91763"),
			edge("PZ-708W"),
		]);
		expect(carrierOrder(data, bikes)?.slots?.map((s) => s.id)).toEqual(
			ids([
				"TK91763",
				"TKS30012",
				"PZ-708W",
				"first",
				"TK91759",
				"TK91764",
				"TH978100",
				"TH979100",
				"TKS30011",
			]),
		);
	});
	it("does not reserve positions when no family can be bought", () => {
		const data = overview([edge("first"), ...priority.map((sku) => edge(sku, "bike-carrier", false))]);
		expect(carrierOrder(data, bikes)).toEqual({
			groups: { main: ids(["first", ...priority]), accessories: [] },
		});
	});
	it("still separates a mislabeled part if the optional filter read is missing", () => {
		const data = overview([edge("PZ-859"), edge("TK91759")]);
		data.products.edges[0]!.node.slug = "adapter-pre-nosice-bicykla-pureinstinct-na-stvorhranne-tyce-pz-859";
		expect(carrierOrder(data, bikes)?.groups).toEqual({
			main: ids(["TK91759"]),
			accessories: ids(["PZ-859"]),
		});
	});
	it("refuses a partial, inconsistent or absent index", () => {
		const data = overview(input);
		expect(carrierOrder({ ...data, tail: null }, bikes)).toBeUndefined();
		expect(carrierOrder({ ...data, products: null }, bikes)).toBeUndefined();
		expect(carrierOrder(overview([...input, ...others]), bikes)).toBeUndefined();
		data.tail.edges[0] = edge("moved");
		expect(carrierOrder(data, bikes)).toBeUndefined();
	});
	it("rejects a changed product with the same boundary cursor", () => {
		const data = overview(input);
		data.tail.edges[0] = { ...edge("replaced"), cursor: data.tail.edges[0]!.cursor };
		expect(carrierOrder(data, bikes)).toBeUndefined();
	});
	it("does not claim a partial slice or an unrelated cursor", () => {
		expect(carrierWindow(ordered.slots, { after: "unknown", first: 12 })).toBeUndefined();
		expect(
			carrierWindow(ordered.slots, { first: 12 })?.restore({
				edges: [],
				totalCount: 0,
				pageInfo: { hasNextPage: false, hasPreviousPage: false },
			}),
		).toBeNull();
	});
	it("walks all 189 cards forward and back over the single main card on page six", async () => {
		const page = (cursor: string | null, direction: "prev" | "next") =>
			loadGroupedPage(parseGroupPosition({ cursor, direction }), 12, async (req) => {
				const take = (items: typeof input, window: ListingWindow) => {
					const i = items.findIndex((e) => e.cursor === (window.after ?? window.before));
					const end = window.last ? (i < 0 ? items.length : i) : i + 1 + window.first!;
					const start = window.last ? Math.max(0, end - window.last) : i + 1;
					return {
						totalCount: items.length,
						edges: items.slice(start, end),
						pageInfo: { hasPreviousPage: start > 0, hasNextPage: end < items.length },
					};
				};
				const window = carrierWindow(ordered.slots, req.main)!;
				const main = window.restore(
					take(
						input.filter((e) => window.ids.includes(e.node.id)),
						{ first: window.ids.length },
					),
				)!;
				return { category: "test", main, accessories: take(parts, req.accessories), all: input.length };
			});
		const rows: string[][] = [];
		let cursor: string | null = null;
		for (let i = 0; i < 16; i++) {
			const outcome = await page(cursor, "next");
			if (outcome.status !== "ok") throw new Error(outcome.status);
			const result = outcome.page;
			rows.push(result.items.map((item) => item.node.id));
			cursor = i === 15 ? result.pageInfo.startCursor : result.pageInfo.endCursor;
		}
		expect(rows.flat()).toEqual([
			...ids(priority),
			...others.map((e) => e.node.id),
			...parts.map((e) => e.node.id),
		]);
		for (let i = 14; i >= 0; i--) {
			const outcome = await page(cursor, "prev");
			if (outcome.status !== "ok") throw new Error(outcome.status);
			expect(outcome.page.items.map((item) => item.node.id)).toEqual(rows[i]);
			cursor = outcome.page.pageInfo.startCursor;
		}
	});
});
