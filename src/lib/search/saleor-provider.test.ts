import { beforeEach, describe, expect, it, vi } from "vitest";

const { executePublicGraphQL } = vi.hoisted(() => ({ executePublicGraphQL: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL }));

import { searchProducts } from "./saleor-provider";

/** One search hit as the `ProductListItem` fragment returns it, complete in `language`. */
function hit(id: string, language: string, isAvailableForPurchase: boolean | null) {
	return {
		node: {
			id,
			isAvailableForPurchase,
			name: "Strešný nosič (SK base row)",
			slug: `stresny-nosic-${id}`,
			translation: {
				name: `Roof rack ${id} ${language}`,
				slug: `roof-rack-${id}-${language.toLowerCase().replace("_", "-")}`,
				description: '{"blocks":[]}',
				seoTitle: `Roof rack ${id}`,
				seoDescription: "Roof rack",
			},
			attributes: [],
			pricing: { priceRange: { start: { gross: { amount: 369.99, currency: "CAD" } } } },
			category: {
				id: "c",
				name: "Nordrive",
				slug: "nordrive-stresne-nosice",
				translation: { name: "Nordrive roof racks", slug: null },
			},
			cardMedia: [],
			variants: [],
		},
		cursor: id,
	};
}

beforeEach(() => executePublicGraphQL.mockReset());

describe("Saleor search, abroad", () => {
	it("asks in the market's own code and carries the channel's purchase switch to every hit", async () => {
		executePublicGraphQL.mockResolvedValue({
			ok: true,
			data: {
				products: {
					totalCount: 2,
					edges: [hit("a", "EN_CA", true), hit("b", "EN_CA", false)],
					pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: null, startCursor: null },
				},
			},
		});

		const result = await searchProducts({ query: "roof", channel: "ca-cad" });

		expect(executePublicGraphQL.mock.calls[0]![1].variables).toMatchObject({
			channel: "ca-cad",
			lang: "EN_CA",
		});
		expect(result.products.map((p) => [p.slug, p.isPurchasable, p.currency])).toEqual([
			["roof-rack-a-en-ca", true, "CAD"],
			["roof-rack-b-en-ca", false, "CAD"],
		]);
	});

	it("treats a missing purchase switch as not purchasable, never as yes", async () => {
		executePublicGraphQL.mockResolvedValue({
			ok: true,
			data: {
				products: {
					totalCount: 1,
					edges: [hit("c", "EN", null)],
					pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: null, startCursor: null },
				},
			},
		});

		const result = await searchProducts({ query: "roof", channel: "us-usd" });

		expect(executePublicGraphQL.mock.calls[0]![1].variables).toMatchObject({ lang: "EN" });
		expect(result.products[0]!.isPurchasable).toBe(false);
	});
});

describe("Saleor search, the category of a hit", () => {
	it("is given by its base slug, though a foreign market carries the translated one", async () => {
		const plain = hit("k", "DE", false);
		const kargo = {
			...plain,
			node: {
				...plain.node,
				category: {
					id: "Q2F0ZWdvcnk6MzQ=",
					name: "Dachträger und Dachkörbe für Transporter",
					// What Saleor holds for Germany (read 2026-11-02), already swapped in by the exact-locale boundary.
					slug: "dachtraeger-und-dachkoerbe-fuer-transporter",
					translation: {
						name: "Dachträger und Dachkörbe für Transporter",
						slug: "dachtraeger-und-dachkoerbe-fuer-transporter",
					},
				},
			},
		};
		executePublicGraphQL.mockResolvedValue({
			ok: true,
			data: {
				products: {
					totalCount: 1,
					edges: [kargo],
					pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: null, startCursor: null },
				},
			},
		});

		const result = await searchProducts({ query: "kargo", channel: "de-eur" });

		expect(result.products[0]!.categorySlug).toBe("kargo-stresne-nosice-a-stresne-kose-na-dodavky");
	});
});

describe('Saleor search never offers the grey "no image" GIF as a thumbnail', () => {
	const PLACEHOLDER =
		"https://cdn.maky.store/thumbnails/products/c32bc543a46f5bf4eff3becb79dffc196d598106ae2608c85b48516_14c60dff_thumbnail_4.gif";
	const REAL = "https://cdn.maky.store/thumbnails/products/roof-rack_thumbnail_1024.webp";

	it("drops the placeholder — the result card then shows its localized no-image state — and keeps a photo", async () => {
		const photo = (url: string, hidden = "") => ({
			url,
			alt: "x",
			type: "IMAGE",
			metadata: [{ key: "cfm_hidden_at", value: hidden }],
		});
		const withPhoto = (id: string, ...cardMedia: ReturnType<typeof photo>[]) => {
			const row = hit(id, "EN_CA", true);
			return { ...row, node: { ...row.node, cardMedia } };
		};
		// What CFM has hidden is no result's picture either, wherever it stands in the gallery.
		const hidden = photo("https://cdn.maky.store/thumbnails/products/new_1024.webp", "2027-01-15T09:30:00Z");
		executePublicGraphQL.mockResolvedValue({
			ok: true,
			data: {
				products: {
					totalCount: 4,
					edges: [
						withPhoto("a", photo(PLACEHOLDER)),
						withPhoto("b", photo(REAL)),
						withPhoto("c", hidden, photo(REAL)),
						withPhoto("d", hidden),
					],
					pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: null, startCursor: null },
				},
			},
		});

		const result = await searchProducts({ query: "roof", channel: "ca-cad" });

		expect(result.products.map((p) => p.thumbnailUrl)).toEqual([undefined, REAL, REAL, undefined]);
		expect(result.products[2]!.card!.image).toBe(REAL);
		expect(result.products[3]!.card!.image).toBe("/placeholder.svg");
	});
});

describe("Saleor search, the order of relevance", () => {
	it("asks for Saleor's own rank of the search, best first", async () => {
		executePublicGraphQL.mockResolvedValue({
			ok: true,
			data: {
				products: { totalCount: 0, edges: [], pageInfo: { hasNextPage: false, hasPreviousPage: false } },
			},
		});
		await searchProducts({ query: "kuga", channel: "sk-eur" });
		// It was RATING, a field no product of the shop carries: "relevance" was no order at all.
		expect(executePublicGraphQL.mock.calls[0]![1].variables).toMatchObject({
			search: "kuga",
			sortBy: "RANK",
			sortDirection: "DESC",
		});
	});
});
