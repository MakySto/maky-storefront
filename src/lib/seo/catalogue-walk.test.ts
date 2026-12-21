import { afterEach, expect, it, vi } from "vitest";
import { publishLearnedCategories } from "@/config/category-routes";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { peekShelfIndex, prewarmShelfIndexes } from "@/lib/search/shelf-source";
import { fetchProductSlugs } from "./product-walk";
import { resetSitemapSnapshotsForTests } from "./sitemap-snapshot";

const { graphql } = vi.hoisted(() => ({ graphql: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL: graphql }));

const { saleorSlug: channel, locale } = CHANNEL_MAP.de;
const search = () =>
	prewarmShelfIndexes(["de"], async () => ({
		edges: [{ node: { id: "1", slug: "carrier" } }],
		pageInfo: { hasNextPage: false },
	}));

afterEach(() => {
	resetSitemapSnapshotsForTests();
	publishLearnedCategories([]);
	vi.restoreAllMocks();
	graphql.mockReset();
});

function page(id: string, next: string | null, onRead?: () => void) {
	const node = {
		id,
		name: "Nosič",
		slug: "nosic-" + id,
		updatedAt: "2026-12-01",
		get translation() {
			onRead?.();
			if (id === "missing") return null;
			return {
				name: "Träger",
				slug: "traeger-" + id,
				description: "Beschreibung",
				seoTitle: "Träger",
				seoDescription: "Für zwei Fahrräder",
			};
		},
		category: { id: "late", slug: "old", name: "Nosiče", translation: { name: "Träger" } },
	};
	const pageInfo = { hasNextPage: next !== null, endCursor: next };
	return { ok: true, data: { products: { edges: [{ node }], pageInfo } } };
}

it.each(["sitemap", "search"])(
	"%s processes a page before the next fetch, but only publishes a complete result",
	async (walk) => {
		const first = vi.fn();
		const missing = vi.fn();
		graphql
			.mockResolvedValueOnce(page("a", "next", first))
			.mockImplementationOnce(async () => {
				expect(first).toHaveBeenCalled();
				return page("missing", "last", missing);
			})
			.mockImplementationOnce(async () => {
				expect(missing).toHaveBeenCalled();
				expect(peekShelfIndex(channel)).toBeUndefined();
				publishLearnedCategories([{ saleorId: "late", baseSlug: "new-base", segments: {} }]);
				return page("b", null);
			});
		if (walk === "sitemap") {
			await expect(fetchProductSlugs(channel, locale)).resolves.toEqual([
				{ slug: "traeger-a", updatedAt: "2026-12-01" },
				{ slug: "traeger-b", updatedAt: "2026-12-01" },
			]);
		} else {
			await search();
			expect(peekShelfIndex(channel)?.docs).toMatchObject([
				{ slug: "traeger-a", categorySlug: "new-base" },
				{ slug: "traeger-b", categorySlug: "new-base" },
			]);
		}
		expect(graphql.mock.calls.map(([, options]) => options.variables.after)).toEqual([null, "next", "last"]);
	},
);

it("discards a partial search index when a later page fails", async () => {
	vi.spyOn(console, "warn").mockImplementation(() => {});
	graphql
		.mockResolvedValueOnce(page("a", "next"))
		.mockResolvedValueOnce({ ok: true, data: { products: null } });
	await search();
	expect(peekShelfIndex(channel)).toBeUndefined();
	graphql.mockResolvedValueOnce(page("b", null));
	await search();
	expect(peekShelfIndex(channel)?.docs.map((row) => row.slug)).toEqual(["traeger-b"]);
});
