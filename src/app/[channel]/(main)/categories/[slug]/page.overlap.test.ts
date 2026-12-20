import { isValidElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import Page from "./page";

const mocks = vi.hoisted(() => ({
	prices: vi.fn(),
	facets: vi.fn(),
	list: vi.fn(),
	groups: vi.fn(),
	overview: vi.fn(),
}));

vi.mock("@/lib/listing/category-prices", () => ({
	READ_ALL_LIMIT: 300,
	getCategoryPriceBands: mocks.prices,
}));
vi.mock("@/lib/listing/category-facets", () => ({ getCategoryFacets: mocks.facets }));
vi.mock("@/lib/listing/product-groups", () => ({ getProductTypeGroups: mocks.groups }));
vi.mock("@/lib/listing/category-outcome", () => ({ readCategoryOutcome: mocks.overview }));
vi.mock("@/lib/listing/category-navigation", () => ({ getCategoryNavigation: async () => null }));
vi.mock("@/lib/homepage/scenery", () => ({ getSceneryOrNone: async () => null }));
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
	mocks.groups.mockResolvedValue({ main: ["type"], accessories: ["parts"] });
	mocks.overview.mockResolvedValue({ status: "found", resource: { ...category, carrierOrder: { groups } } });
	mocks.list.mockResolvedValue({ ok: true, data: { category } });
});

// Run just the two server components, stopping at the client listing.
function child(node: unknown, name: string): ReactNode {
	if (Array.isArray(node)) return node.map((item) => child(item, name)).find(Boolean);
	if (!isValidElement<{ children?: ReactNode }>(node)) return null;
	if (typeof node.type === "function" && node.type.name === name) return node;
	return child(node.props.children, name);
}

async function render(sort?: string) {
	const props = {
		params: Promise.resolve({ channel: "sk-eur", slug: category.slug }),
		searchParams: Promise.resolve({ sort }),
	};
	async function run(node: ReactNode, name: string) {
		const component = child(node, name);
		if (!isValidElement(component) || typeof component.type !== "function") throw Error(name);
		return (component.type as (props: unknown) => Promise<ReactNode>)(component.props);
	}
	const listing = await run(await run(Page(props), "CategoryContent"), "CategoryProducts");
	const client = child(listing, "CategoryPageClient");
	if (!isValidElement(client)) throw Error("missing client");
	return client.props;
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
