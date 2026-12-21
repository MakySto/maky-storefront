import { isValidElement, type ComponentProps, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import Page from "./page";
import type { CategoryPageClient } from "./client";
import { NO_PRODUCTS_SENTINEL_ID } from "@/lib/fitment/plp-vehicle-filter";

const mocks = vi.hoisted(() => ({
	prices: vi.fn(),
	facets: vi.fn(),
	list: vi.fn(),
	groups: vi.fn(),
	overview: vi.fn(),
	vehicle: vi.fn(),
	shelves: vi.fn(),
	navigation: vi.fn(),
}));

vi.mock("@/lib/listing/category-prices", () => ({
	READ_ALL_LIMIT: 300,
	getCategoryPriceBands: mocks.prices,
}));
vi.mock("@/lib/listing/category-facets", () => ({ getCategoryFacets: mocks.facets }));
vi.mock("@/lib/listing/product-groups", () => ({ getProductTypeGroups: mocks.groups }));
vi.mock("@/lib/listing/category-outcome", () => ({ readCategoryOutcome: mocks.overview }));
vi.mock("@/lib/listing/category-navigation", () => ({ getCategoryNavigation: mocks.navigation }));
vi.mock("@/lib/homepage/scenery", () => ({ getSceneryOrNone: async () => null }));
vi.mock(import("@/lib/fitment/plp-vehicle-filter"), async (load) => ({
	...(await load()),
	resolveVehicleListingFilter: mocks.vehicle,
}));
vi.mock(import("@/lib/fitment/vehicle-set-shelves"), async (load) => ({
	...(await load()),
	getVehicleSetShelves: mocks.shelves,
}));
vi.mock("@/lib/fitment/provider", () => ({ loadFitmentDataset: async () => ({ dataset: null }) }));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL: mocks.list }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("next/cache", () => ({ cacheTag: vi.fn(), cacheLife: vi.fn() }));

const pageInfo = { hasNextPage: false, hasPreviousPage: false, endCursor: null, startCursor: null };
const empty = { edges: [], totalCount: 0, pageInfo };
const category = {
	slug: "nosice-bicyklov",
	id: "shelf",
	name: "Nosiče bicyklov",
	products: empty,
	main: empty,
	accessories: empty,
	all: { totalCount: 0 },
};
const groups = { main: ["A"], accessories: ["Z"] };
const facets = {
	brands: [{ name: "Thule", slug: "thule", count: 2 }],
	volumes: [],
	productGroups: { main: ["B"], accessories: ["C"] },
};

function deferred() {
	let resolve!: (value: unknown) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise((ok, fail) => {
		resolve = ok;
		reject = fail;
	});
	return { promise, resolve, reject };
}

beforeEach(() => {
	vi.resetAllMocks();
	mocks.prices.mockResolvedValue(null);
	mocks.facets.mockResolvedValue(null);
	mocks.navigation.mockResolvedValue(null);
	mocks.vehicle.mockResolvedValue({ state: "no-vehicle", requested: false });
	mocks.groups.mockResolvedValue({ main: ["type"], accessories: ["parts"] });
	mocks.overview.mockResolvedValue({ status: "found", resource: { ...category, carrierOrder: { groups } } });
	mocks.list.mockResolvedValue({ ok: true, data: { category } });
});

// Render the server listing and its optional row of category chips up to the client boundary.
function child(node: unknown, name: string): ReactNode {
	if (Array.isArray(node)) return node.map((item) => child(item, name)).find(Boolean);
	if (!isValidElement<{ children?: ReactNode }>(node)) return null;
	if (typeof node.type === "function" && node.type.name === name) return node;
	return child(node.props.children, name);
}

async function render(
	sort?: string,
	slug = category.slug,
	vehicle?: string,
	extras: Record<string, string> = {},
	channel = "sk-eur",
) {
	const props = {
		params: Promise.resolve({ channel, slug }),
		searchParams: Promise.resolve({ sort, vehicle, ...extras }),
	};
	async function run(node: ReactNode, name: string) {
		const component = child(node, name);
		if (!isValidElement(component) || typeof component.type !== "function") throw Error(name);
		return (component.type as (props: unknown) => Promise<ReactNode>)(component.props);
	}
	const content = await run(Page(props), "CategoryContent");
	const [listing, nav] = await Promise.all([
		run(content, "CategoryProducts"),
		child(content, "VehicleSubcategoryNav") ? run(content, "VehicleSubcategoryNav") : null,
	]);
	const client = child(listing, "CategoryPageClient");
	if (!isValidElement<ComponentProps<typeof CategoryPageClient>>(client)) throw Error("missing client");
	return { ...client.props, nav: isValidElement(nav) ? nav.props : null };
}

it.each([undefined, "price_asc"])(
	"overlaps the listing with both panel reads when the order is known (%s)",
	async (sort) => {
		const prices = deferred();
		const counts = deferred();
		mocks.prices.mockReturnValue(prices.promise);
		mocks.facets.mockReturnValue(counts.promise);
		const rendered = render(sort);
		await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledOnce(), { timeout: 4000 });
		expect(mocks.prices).toHaveBeenCalledOnce();
		expect(mocks.facets).toHaveBeenCalledOnce();
		expect(mocks.groups).not.toHaveBeenCalled();
		const variables = mocks.list.mock.calls[0][1].variables;
		expect(variables).toMatchObject({ lang: "SK", skipTranslations: true });
		expect(variables).toMatchObject(
			sort
				? { sortBy: { field: "PRICE", direction: "ASC" } }
				: { mainFilter: { ids: groups.main }, accessoriesFilter: { ids: groups.accessories } },
		);
		counts.resolve(facets);
		prices.resolve({ currency: "EUR", boundaries: [30, 100] });
		expect(await rendered).toMatchObject({ brandFacets: facets.brands, priceFilter: { currency: "EUR" } });
	},
);

it.each([undefined, "price_asc"])(
	"keeps English Canadian card translations on both slug attempts (%s)",
	async (sort) => {
		const translation = {
			name: "Bike racks",
			slug: "bike-racks",
			description: "Roof racks",
			seoTitle: "Bike racks",
			seoDescription: "Bicycle carriers",
		};
		mocks.list.mockResolvedValueOnce({ ok: true, data: { category: null } });
		mocks.list.mockResolvedValue({ ok: true, data: { category: { ...category, translation } } });
		await render(sort, category.slug, undefined, {}, "ca-cad");
		expect(mocks.list.mock.calls.map(([, options]) => options.variables)).toEqual(
			[null, "EN_CA"].map((slugLang) =>
				expect.objectContaining({ lang: "EN_CA", slugLang, skipTranslations: false }),
			),
		);
	},
);

it("streams a slow price section separately once makers establish the grid width", async () => {
	const prices = deferred();
	mocks.prices.mockReturnValue(prices.promise);
	mocks.facets.mockResolvedValue(facets);
	// The listing itself must finish before the first price answer.
	const page = await render();
	expect(page.brandFacets).toEqual(facets.brands);
	expect(page.priceFilter).toBeNull();
	expect(page.deferredPrices).toBeInstanceOf(Promise);
	prices.resolve({ currency: "EUR", boundaries: [30, 100] });
	const pricesShown = await page.deferredPrices;
	expect(pricesShown?.currency).toBe("EUR");
	expect(pricesShown?.ranges.map(({ value }) => value)).toEqual(["0-30", "30-100", "100-"]);
	expect(mocks.prices).toHaveBeenCalledOnce();
	expect(mocks.list).toHaveBeenCalledOnce();
});

it("leaves other choices intact when a streamed price read fails", async () => {
	const prices = deferred();
	mocks.prices.mockReturnValue(prices.promise);
	mocks.facets.mockResolvedValue(facets);
	const page = await render();
	prices.reject(Error("timeout"));
	await expect(page.deferredPrices).resolves.toBeNull();
	expect(page.brandFacets).toEqual(facets.brands);
});

it.each([
	{ withBrand: false, extras: undefined },
	{ withBrand: true, extras: { price: "30-100" } },
] as const)(
	"waits if the prices determine the layout or the active chip ($withBrand)",
	async ({ withBrand, extras }) => {
		const prices = deferred();
		mocks.prices.mockReturnValue(prices.promise);
		mocks.facets.mockResolvedValue(withBrand ? facets : null);
		const listing = render(undefined, category.slug, undefined, extras);
		await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledOnce());
		prices.resolve({ currency: "EUR", boundaries: [30, 100] });
		const page = await listing;
		expect(page.deferredPrices).toBeUndefined();
		expect(page.priceFilter?.currency).toBe("EUR");
	},
);

it("still uses the facet split without a carrier index and survives an unavailable price filter", async () => {
	mocks.overview.mockResolvedValue({ status: "found", resource: category });
	const counts = deferred();
	mocks.facets.mockReturnValue(counts.promise);
	const prices = deferred();
	mocks.prices.mockReturnValue(prices.promise);
	const rendered = render();
	await vi.waitFor(() => expect(mocks.groups).toHaveBeenCalledOnce());
	expect(mocks.list).not.toHaveBeenCalled();
	counts.resolve(facets);
	await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledOnce());
	expect(mocks.list.mock.calls[0][1].variables.mainFilter).toEqual({ ids: ["B"] });
	prices.reject(Error("timeout"));
	expect(await rendered).toMatchObject({ brandFacets: facets.brands, priceFilter: null });
});

const rootChip = { id: "shelf", label: null, current: true, baseSlug: "stresne-nosice" };

it("starts the panel during one car lookup shared by counts and products, without leaking to the next visit", async () => {
	mocks.navigation.mockResolvedValue({ chips: [rootChip] });
	const selection = deferred();
	mocks.vehicle.mockReturnValueOnce(selection.promise);
	mocks.shelves.mockResolvedValue({ categoryOf: new Map([["A", "shelf"]]) });
	const selected = render("price_asc", "stresne-nosice", "1");
	await vi.waitFor(() => expect(mocks.vehicle).toHaveBeenCalledOnce());
	expect(mocks.vehicle).toHaveBeenCalledWith(
		"vehicle",
		expect.objectContaining({ categorySlug: "stresne-nosice" }),
	);
	expect(mocks.prices).toHaveBeenCalledOnce();
	expect(mocks.facets).toHaveBeenCalledOnce();
	expect(mocks.list).not.toHaveBeenCalled();
	selection.resolve({
		state: "active",
		productIds: ["A"],
		vehicleLabel: "Polo",
		monthDependent: false,
		isDemo: false,
	});
	expect(await selected).toMatchObject({ nav: { chips: [{ vehicleCount: 1 }] } });
	expect(mocks.shelves).toHaveBeenCalledExactlyOnceWith("sk-eur", ["A"]);
	expect(mocks.list.mock.calls[0][1].variables.filter).toMatchObject({ ids: ["A"] });

	expect((await render("price_asc", "stresne-nosice")).nav).toHaveProperty("chips", [rootChip]);
	expect(mocks.vehicle).toHaveBeenCalledTimes(2);
	expect(mocks.shelves).toHaveBeenCalledOnce();
	expect(mocks.list).toHaveBeenCalledTimes(2);
	expect(mocks.list.mock.calls[1][1].variables.filter?.ids).toBeUndefined();
});

it("keeps an explicit empty car answer empty without a shelf lookup", async () => {
	mocks.navigation.mockResolvedValue({ chips: [rootChip] });
	mocks.vehicle.mockResolvedValue({ state: "empty", vehicleLabel: "Polo", isDemo: false });
	await render("price_asc", "stresne-nosice", "1");
	expect(mocks.vehicle).toHaveBeenCalledOnce();
	expect(mocks.shelves).not.toHaveBeenCalled();
	expect(mocks.list).toHaveBeenCalledOnce();
	expect(mocks.list.mock.calls[0][1].variables.filter.ids).toEqual([NO_PRODUCTS_SENTINEL_ID]);
});

it("does not ask for garage data when even an explicit vehicle request is out of scope", async () => {
	await render("price_asc", "prislusenstvo", "1");
	expect(mocks.vehicle).not.toHaveBeenCalled();
	expect(mocks.shelves).not.toHaveBeenCalled();
	expect(mocks.list).toHaveBeenCalledOnce();
	expect(mocks.list.mock.calls[0][1].variables.filter?.ids).toBeUndefined();
});

it("respects the all-vehicles override even on a covered subcategory", async () => {
	mocks.navigation.mockResolvedValue({ chips: [rootChip] });
	mocks.vehicle.mockResolvedValue({ state: "offered", vehicleLabel: "Polo", reason: "all" });
	await render("price_asc", "thule-stresne-nosice", "0");
	expect(mocks.vehicle).toHaveBeenCalledExactlyOnceWith(
		"all",
		expect.objectContaining({ categorySlug: "thule-stresne-nosice" }),
	);
	expect(mocks.shelves).not.toHaveBeenCalled();
	expect(mocks.list.mock.calls[0][1].variables.filter?.ids).toBeUndefined();
});

it("never starts compatibility, listing or panel reads for an absent category", async () => {
	mocks.overview.mockResolvedValue({ status: "not-found" });
	await expect(render(undefined, "stresne-nosice", "1")).rejects.toThrow(/404/);
	for (const read of [mocks.vehicle, mocks.shelves, mocks.list, mocks.prices, mocks.facets, mocks.groups]) {
		expect(read).not.toHaveBeenCalled();
	}
});

it("requests only the remaining accessory slots when the ranked carrier window is known", async () => {
	const slots = [{ id: "A", cursor: "first" }];
	mocks.overview.mockResolvedValue({
		status: "found",
		resource: { ...category, carrierOrder: { groups, slots } },
	});
	await render();
	expect(mocks.list).toHaveBeenCalledOnce();
	expect(mocks.list.mock.calls[0][1].variables).toMatchObject({
		mainFirst: 1,
		mainFilter: { ids: ["A"] },
		accessoriesFirst: 11,
		accessoriesFilter: { ids: ["Z"] },
	});
});

it.each([
	[{ brand: "thule" }, 4],
	[{ brand: "thule", price: "100-200" }, 1],
	[{ brand: "thule,spinder" }, 1],
	[{ brand: "thule", cursor: "m~abc", direction: "next" }, 1],
] as const)("uses the maker window only on its own first page %o", async (params, expected) => {
	mocks.facets.mockResolvedValue({ ...facets, brandGroups: [{ slug: "thule", main: 8, accessories: 8 }] });
	await render(undefined, category.slug, undefined, params);
	expect(mocks.list).toHaveBeenCalledOnce();
	const variables = mocks.list.mock.calls[0][1].variables;
	expect(variables.accessoriesFirst).toBe(expected);
	expect(variables.mainFilter.attributes).toEqual(variables.allFilter.attributes);
	expect(variables.accessoriesFilter.attributes).toEqual(variables.allFilter.attributes);
});

it("does not block a brand filter on a cold maker read", async () => {
	const counts = deferred();
	mocks.facets.mockReturnValue(counts.promise);
	const pending = render(undefined, category.slug, undefined, { brand: "thule" });
	await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledOnce());
	expect(mocks.list.mock.calls[0][1].variables.accessoriesFirst).toBe(1);
	counts.resolve(facets);
	await pending;
});
