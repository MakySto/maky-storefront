import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CHANNEL_MAP } from "@/lib/channel-map";

/**
 * The homepage's featured products: the owner's collection first, the market's own shelves where
 * it holds nothing the market sells (owner, 2026-11-29). The transport is mocked at its answer; the
 * exact-locale check is the real one, so the homepage can only show a product a category page in
 * the same market would show.
 */

type Answer = { ok: true; data: unknown } | { ok: false; error: { type: string; message: string } };
let collection: Answer;
let categories: Answer;
let shelves: Record<string, Answer> = {};
const sent: {
	operation: string;
	variables: Record<string, unknown>;
	text: string;
	retry?: boolean;
	signal?: AbortSignal;
}[] = [];
/** Shelf reads running at once, and the most there ever were. */
let inFlight = 0;
let mostInFlight = 0;
/** A clock the shelf reads move forward, `shelfTakesMs` per read. */
let clock = 0;
let shelfTakesMs = 0;

vi.mock("@/lib/graphql", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/graphql")>()),
	executePublicGraphQL: async (
		document: { toString(): string },
		options: { variables: Record<string, unknown>; retry?: boolean; signal?: AbortSignal },
	) => {
		const operation = /query (\w+)/.exec(document.toString())?.[1] ?? "?";
		const { variables, retry, signal } = options;
		sent.push({ operation, variables, text: document.toString(), retry, signal });
		if (operation === "ProductListByCollection") return collection;
		if (operation === "CategoriesBySlug") return categories;
		const filter = options.variables.filter as { categories: string[] };
		inFlight++;
		mostInFlight = Math.max(mostInFlight, inFlight);
		await new Promise((resolve) => setTimeout(resolve, 2));
		clock += shelfTakesMs;
		inFlight--;
		return shelves[filter.categories[0]] ?? { ok: true, data: { products: { edges: [] } } };
	},
}));

vi.mock("next/cache", async (importOriginal) => ({
	...(await importOriginal<typeof import("next/cache")>()),
	cacheLife: () => {},
	cacheTag: () => {},
}));

const {
	getFeaturedSelection,
	featuredShelfSlugs,
	keepFeaturedShelves,
	prewarmFeaturedShelves,
	FEATURED_PRODUCTS_LIMIT,
} = await import("./featured");
const { MAX_AGE_MS, REFRESH_AFTER_MS, SETTLED_AFTER_MS, __forgetShelves, expireShelf, shelvesTouchedBy } =
	await import("./shelf-store");
const { HOMEPAGE_BRAND_SLUGS } = await import("@/lib/brands/catalog");

const SK = CHANNEL_MAP.sk.saleorSlug;
const DE = CHANNEL_MAP.de.saleorSlug;
const ALL_HOME = [
	"stresne-nosice",
	"stresne-boxy",
	"nosice-bicyklov",
	"nosice-lyzi",
	"snehove-retaze",
	"stresne-stany",
	"autochladnicky",
];

function product(id: string, name: string, brand: string, overrides: Record<string, unknown> = {}) {
	return {
		id,
		isAvailableForPurchase: true,
		name,
		slug: id,
		translation: null,
		created: "2026-01-01T00:00:00Z",
		rating: null,
		attributes: [
			{
				attribute: {
					name: "Výrobca",
					slug: "manufacturer",
					externalReference: null,
					unit: null,
					translation: null,
				},
				values: [{ name: brand, translation: null }],
			},
		],
		category: null,
		pricing: null,
		thumbnail: null,
		...overrides,
	};
}

/** A product with the five translated fields exact-locale demands abroad. */
function translated(id: string, name: string) {
	return product(id, name, "Thule", {
		attributes: [],
		translation: {
			name: `${name} (DE)`,
			slug: `${id}-de`,
			description: '{"blocks":[]}',
			seoTitle: name,
			seoDescription: name,
		},
	});
}

const edges = (nodes: unknown[]) => nodes.map((node) => ({ node, cursor: "c" }));
const collectionOf = (nodes: unknown[] | null): Answer => ({
	ok: true,
	data: {
		collection: nodes && {
			id: "col",
			name: "Featured",
			slug: "featured-products",
			// No translation of the collection itself: its name is never shown.
			translation: null,
			products: { edges: edges(nodes), totalCount: nodes.length },
		},
	},
});
const categoryIds = (slugs: string[]): Answer => ({
	ok: true,
	data: { categories: { edges: slugs.map((slug) => ({ node: { id: `cat-${slug}`, slug, name: slug } })) } },
});
const shelf = (nodes: unknown[]): Answer => ({ ok: true, data: { products: { edges: edges(nodes) } } });

beforeEach(() => {
	collection = collectionOf(null);
	categories = categoryIds(ALL_HOME);
	shelves = {};
	sent.length = 0;
	__forgetShelves();
	mostInFlight = 0;
	clock = 0;
	shelfTakesMs = 0;
	vi.spyOn(performance, "now").mockImplementation(() => clock);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("the owner's collection", () => {
	it("is shown in his order when it holds products this market sells", async () => {
		collection = collectionOf([product("a", "A", "Thule"), product("b", "B", "Menabo")]);
		const selection = await getFeaturedSelection(SK, ALL_HOME);

		expect(selection).toMatchObject({ source: "collection" });
		expect(selection?.source === "collection" && selection.products.map((p) => p.id)).toEqual(["a", "b"]);
		expect(sent.map((s) => s.operation)).toEqual(["ProductListByCollection"]);
	});

	it("is shown abroad without a translation of its own; only its products must be this market's", async () => {
		collection = collectionOf([translated("a", "Thule Epos 3"), product("b", "Nur slowakisch", "Thule")]);
		const selection = await getFeaturedSelection(DE, ALL_HOME);

		expect(selection?.source === "collection" && selection.products.map((p) => p.name)).toEqual([
			"Thule Epos 3 (DE)",
		]);
	});

	it("is asked for no more than the section shows", async () => {
		collection = collectionOf([product("a", "A", "Thule")]);
		await getFeaturedSelection(SK, ALL_HOME);
		expect(sent[0]?.variables).toMatchObject({ slug: "featured-products", first: FEATURED_PRODUCTS_LIMIT });
	});

	it("is asked once per lookup, both lookups within one deadline", async () => {
		await getFeaturedSelection(DE, ["stresne-nosice"]);
		expect(sent.map((s) => s.retry)).toEqual([false, false]);
		expect(sent[0]?.signal).toBeInstanceOf(AbortSignal);
		expect(sent[1]?.signal).toBe(sent[0]?.signal);
	});
});

describe("the market's shelves, where the collection holds nothing the market sells", () => {
	it("asks every offered homepage shelf but the roof racks for in-stock products of the approved makers", async () => {
		shelves["cat-nosice-bicyklov"] = shelf([product("e", "Nosič bicyklov Thule Epos 3", "Thule")]);
		await getFeaturedSelection(SK, ["stresne-nosice", "nosice-bicyklov", "autochladnicky"]);

		const asked = sent.filter((s) => s.operation === "HomepageShelf");
		expect(asked.map((s) => (s.variables.filter as { categories: string[] }).categories)).toEqual([
			["cat-nosice-bicyklov"],
			["cat-autochladnicky"],
		]);
		expect(asked[0]?.variables).toMatchObject({
			channel: SK,
			sortBy: { field: "PRICE", direction: "DESC" },
			filter: {
				attributes: [{ slug: "manufacturer", values: [...HOMEPAGE_BRAND_SLUGS] }],
				stockAvailability: "IN_STOCK",
				isAvailable: true,
				isVisibleInListing: true,
			},
		});
		expect(HOMEPAGE_BRAND_SLUGS).not.toContain("cruz");
		// The count under this filter was a third of the query's time on Saleor; nothing shows it.
		expect(asked[0]?.text).not.toMatch(/totalCount|pageInfo/);
	});

	it("never asks for a shelf this market does not sell", async () => {
		expect(await getFeaturedSelection(DE, ["stresne-nosice"])).toBeNull();
		// Abroad the collection is looked up twice (base slug, then translated slug); no shelf is asked.
		expect(sent.every((s) => s.operation === "ProductListByCollection")).toBe(true);
	});

	it("says beforehand which shelves there are to draw from", () => {
		expect(featuredShelfSlugs(["autochladnicky", "stresne-nosice", "stresne-boxy"])).toEqual([
			"stresne-boxy",
			"autochladnicky",
		]);
		expect(featuredShelfSlugs(["stresne-nosice"])).toEqual([]);
	});

	it("keeps the menu's order of shelves, up to five products each, and leaves empty shelves out", async () => {
		shelves["cat-stresne-boxy"] = shelf([
			product("m1", "Strešný box Thule Motion 3 - XXL - Titan", "Thule"),
			product("m2", "Strešný box Thule Motion 3 - XXL - Black", "Thule"),
			product("d1", "Strešný box Menabo Diamond 500", "Menabo"),
			product("v1", "Strešný box Thule Vector M", "Thule"),
			product("f1", "Strešný box Thule Force XT L", "Thule"),
			product("f2", "Strešný box Thule Pacific 200", "Thule"),
			product("f3", "Strešný box Thule Touring M", "Thule"),
		]);
		shelves["cat-autochladnicky"] = shelf([product("c1", "Autochladnička Pro-USER CoolZ 40", "Pro-USER")]);
		const selection = await getFeaturedSelection(SK, ALL_HOME);

		expect(selection?.source).toBe("shelves");
		const got = selection?.source === "shelves" ? selection.shelves : [];
		expect(got.map((s) => s.slug)).toEqual(["stresne-boxy", "autochladnicky"]);
		expect(got[0]?.products.map((p) => p.id)).toEqual(["m1", "d1", "v1", "f1", "f2"]);
	});

	it("leaves out a product that cannot be bought here", async () => {
		shelves["cat-nosice-lyzi"] = shelf([
			product("x", "Nosič lyží Thule SnowPack 6", "Thule", { isAvailableForPurchase: false }),
		]);
		expect(await getFeaturedSelection(SK, ["nosice-lyzi"])).toBeNull();
	});

	it("shows the shelves that answered when one cannot be read, and names the one left out", async () => {
		shelves["cat-stresne-boxy"] = shelf([product("m1", "Strešný box Thule Motion 3", "Thule")]);
		shelves["cat-nosice-lyzi"] = { ok: false, error: { type: "network", message: "timeout" } };
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		const selection = await getFeaturedSelection(SK, ["stresne-boxy", "nosice-lyzi"]);
		expect(selection?.source === "shelves" && selection.shelves.map((s) => s.slug)).toEqual(["stresne-boxy"]);
		expect(warn).toHaveBeenCalledWith(
			expect.stringMatching(/featured shelves left out for sk-eur: nosice-lyzi/),
		);
		// The next visitor is not made to wait for it again: a slow Saleor is asked every two minutes at most.
		await getFeaturedSelection(SK, ["stresne-boxy", "nosice-lyzi"]);
		expect(sent.filter((s) => s.operation === "HomepageShelf")).toHaveLength(2);
	});

	it("leaves the section out when no shelf could be read", async () => {
		shelves["cat-nosice-lyzi"] = { ok: false, error: { type: "network", message: "timeout" } };
		vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(await getFeaturedSelection(SK, ["nosice-lyzi"])).toBeNull();
	});

	it("leaves the section out when the category ids cannot be read", async () => {
		categories = { ok: false, error: { type: "network", message: "timeout" } };
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(await getFeaturedSelection(SK, ALL_HOME)).toBeNull();
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("homepage categories unavailable: timeout"));
		// Asked once, not once per shelf.
		expect(sent.filter((s) => s.operation === "CategoriesBySlug")).toHaveLength(1);
	});

	it("reads one shelf at a time, so a homepage never holds more than one Saleor slot", async () => {
		await getFeaturedSelection(SK, ALL_HOME);
		expect(sent.filter((s) => s.operation === "HomepageShelf")).toHaveLength(6);
		expect(mostInFlight).toBe(1);
	});

	it("starts no further shelf once the reads have used their time; the next visitor asks for those", async () => {
		shelfTakesMs = 4_500;
		for (const slug of ALL_HOME) shelves[`cat-${slug}`] = shelf([product(slug, `Produkt ${slug}`, "Thule")]);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		const selection = await getFeaturedSelection(SK, ALL_HOME);
		// 0 → 4.5 s → 9 s: the third shelf would start past the 8 s budget.
		expect(selection?.source === "shelves" && selection.shelves.map((s) => s.slug)).toEqual([
			"stresne-boxy",
			"nosice-bicyklov",
		]);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("nosice-lyzi (out of time)"));
		expect(sent.filter((s) => s.operation === "HomepageShelf")).toHaveLength(2);

		const next = await getFeaturedSelection(SK, ALL_HOME);
		expect(next?.source === "shelves" && next.shelves.map((s) => s.slug)).toEqual([
			"stresne-boxy",
			"nosice-bicyklov",
			"nosice-lyzi",
			"snehove-retaze",
		]);
		expect(sent.filter((s) => s.operation === "HomepageShelf")).toHaveLength(4);
	});

	it("takes an answer without a product list for a fault, not for an empty shelf", async () => {
		shelves["cat-nosice-lyzi"] = { ok: true, data: { products: null } };
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(await getFeaturedSelection(SK, ["nosice-lyzi"])).toBeNull();
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("no product list"));
	});

	it("takes an answer without a category list for a fault, which is forgotten in minutes and not in an hour", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		shelves["cat-nosice-lyzi"] = shelf([product("lyze", "Nosič lyží", "Thule")]);
		categories = { ok: true, data: { categories: null } };
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(await getFeaturedSelection(SK, ["nosice-lyzi"])).toBeNull();
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("homepage categories unavailable: no list"));

		categories = categoryIds(ALL_HOME);
		vi.setSystemTime(Date.now() + 3 * 60_000);
		expect(await getFeaturedSelection(SK, ["nosice-lyzi"])).not.toBeNull();
		vi.useRealTimers();
	});

	it("shows a product that has moved to another shelf once, as the shelf read last knows it", async () => {
		const priced = (slug: string, amount: number) =>
			product("moved", "Nosič lyží", "Thule", {
				slug,
				pricing: { priceRange: { start: { gross: { amount, currency: "EUR" } } } },
			});
		const shown = async () => {
			const selection = await getFeaturedSelection(SK, ["stresne-boxy", "nosice-lyzi"]);
			if (selection?.source !== "shelves") return selection;
			return selection.shelves.map(({ slug, products }) => [slug, ...products.map((p) => p.slug)]);
		};
		vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22, 12) });
		try {
			shelves["cat-stresne-boxy"] = shelf([priced("model", 99), product("box", "Strešný box", "Thule")]);
			expect(await shown()).toEqual([["stresne-boxy", "model", "box"]]);

			// Moved, renamed and dearer, and the notice names neither the old address nor the product's id.
			vi.setSystemTime(Date.now() + 60_000);
			shelves["cat-stresne-boxy"] = shelf([product("box", "Strešný box", "Thule")]);
			shelves["cat-nosice-lyzi"] = shelf([priced("model-new", 149)]);
			for (const touched of shelvesTouchedBy(SK, { slugs: ["model-new"], categorySlug: "nosice-lyzi" }))
				expireShelf(SK, touched);
			expect(await shown()).toEqual([
				["stresne-boxy", "box"],
				["nosice-lyzi", "model-new"],
			]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("leaves the section out when the collection cannot be read", async () => {
		collection = { ok: false, error: { type: "network", message: "timeout" } };
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		expect(await getFeaturedSelection(SK, ALL_HOME)).toBeNull();
		expect(sent.map((s) => s.operation)).toEqual(["ProductListByCollection"]);
		warn.mockRestore();
	});
});

describe("reading ahead of the visitors", () => {
	const reads = () => sent.filter((s) => s.operation === "HomepageShelf").map((s) => s.variables.channel);

	it("fills every shelf of the given markets at boot, and the first visitor asks Saleor for none", async () => {
		vi.spyOn(console, "log").mockImplementation(() => {});
		for (const slug of ALL_HOME) shelves[`cat-${slug}`] = shelf([product(slug, `Produkt ${slug}`, "Thule")]);
		await prewarmFeaturedShelves(["sk", "de"]);
		expect(reads()).toEqual([...Array<string>(6).fill(SK), ...Array<string>(6).fill(DE)]);
		// The categories have the same ids in every market.
		expect(sent.filter((s) => s.operation === "CategoriesBySlug")).toHaveLength(1);
		expect(mostInFlight).toBe(1);

		const selection = await getFeaturedSelection(SK, ALL_HOME);
		expect(selection?.source === "shelves" && selection.shelves).toHaveLength(6);
		expect(reads()).toHaveLength(12);
	});

	it("gives up on the first failure, and says which market it was", async () => {
		shelves["cat-nosice-bicyklov"] = { ok: false, error: { type: "network", message: "timeout" } };
		await expect(prewarmFeaturedShelves(["sk", "de"])).rejects.toThrow(/^sk-eur: .*nosice-bicyklov.*timeout/);
		expect(reads()).toHaveLength(2);
	});

	it("leaves what boot could not read to the keeper, once Saleor is well", async () => {
		vi.useFakeTimers();
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		shelves["cat-nosice-bicyklov"] = { ok: false, error: { type: "network", message: "timeout" } };
		const stop = keepFeaturedShelves();
		try {
			const boot = expect(prewarmFeaturedShelves(["sk", "de"])).rejects.toThrow(/timeout/);
			await vi.advanceTimersByTimeAsync(5);
			await boot;
			delete shelves["cat-nosice-bicyklov"];
			await vi.advanceTimersByTimeAsync(60_000);
			// Two reads at boot, the second failed; then the eleven that were missing, one after another.
			expect(reads()).toHaveLength(2 + 11);
			expect(mostInFlight).toBe(1);
			expect(warn).not.toHaveBeenCalled();
		} finally {
			stop();
			vi.useRealTimers();
		}
	});

	it("keeps them from running out, with the prices of the moment", async () => {
		vi.useFakeTimers();
		shelves["cat-nosice-lyzi"] = shelf([product("old", "Nosič lyží", "Thule")]);
		const visit = async () => {
			const selection = getFeaturedSelection(SK, ["nosice-lyzi"]);
			await vi.advanceTimersByTimeAsync(5);
			const shown = await selection;
			return shown?.source === "shelves" && shown.shelves[0]?.products.map((p) => p.id);
		};
		const stop = keepFeaturedShelves();
		try {
			await vi.advanceTimersByTimeAsync(SETTLED_AFTER_MS);
			expect(await visit()).toEqual(["old"]);
			shelves["cat-nosice-lyzi"] = shelf([product("new", "Nosič lyží", "Thule")]);
			await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS + 60_000);
			expect(reads()).toHaveLength(2);
			await vi.advanceTimersByTimeAsync(MAX_AGE_MS - REFRESH_AFTER_MS);
			expect(await visit()).toEqual(["new"]);
			expect(reads()).toHaveLength(2);
		} finally {
			stop();
			vi.useRealTimers();
		}
	});
});
