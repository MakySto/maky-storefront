import { cacheLife, cacheTag } from "next/cache";
import {
	CategoriesBySlugDocument,
	OrderDirection,
	ProductListByCollectionDocument,
	ProductListPaginatedDocument,
	ProductOrderField,
	StockAvailability,
	type ProductListByCollectionQuery,
	type ProductListItemFragment,
} from "@/gql/graphql";
import { categoriesFor } from "@/config/categories";
import { getLocaleConfigByLocale, getLocaleFromChannel } from "@/config/locale";
import { HOMEPAGE_BRAND_SLUGS } from "@/lib/brands/catalog";
import { answered, faulted, valueOrThrow, type CachedRead } from "@/lib/cache-fault";
import { CACHE_PROFILES, applyCacheProfile } from "@/lib/cache-manifest";
import { executePublicGraphQL } from "@/lib/graphql";
import { BRAND_ATTRIBUTE_SLUG } from "@/lib/listing/facet-params";
import { resolveExactLocaleProducts } from "@/lib/saleor/exact-locale";
import { lookupBySlug } from "@/lib/saleor/slug-lookup";
import { sitemapTag } from "@/lib/seo/catalogue-walk";
import { pickAcrossBrands } from "./featured-groups";

/**
 * The products the homepage recommends (owner's choice on 2026-11-29: "Kolekcia + automatická
 * náhrada").
 *
 * 1. The Saleor collection `featured-products`, hand-picked by the owner, in his order. Only its
 *    PRODUCTS have to be this market's: they go through the same exact-locale check as every
 *    product card. The collection's own name is never shown (the section has its own heading), so a
 *    collection without a translation is no reason to show nothing — which is what the homepage did
 *    abroad before, on top of the collection never having been created (2026-11-28: no market had a
 *    single product on its homepage).
 * 2. Where the collection holds nothing this market sells: the market's own shelves. For every
 *    homepage category the market offers (`lib/market-assortment.ts`) up to five products that are
 *    in stock, can be bought here and come from a maker the homepage may show (CLAUDE.md §6, never
 *    Cruz, HAK-SYSTEM, GALIA, ORIS or JAEGER), spread over makers and models (`pickAcrossBrands`).
 *    The roof-rack sets are left out: each is made for one car, and the homepage shows them for the
 *    visitor's own car, not as a recommendation to everyone.
 *
 * A market with neither gets no section, as before: no heading over an empty row.
 */

export const FEATURED_COLLECTION_SLUG = "featured-products";

/** Two rows of five on a wide desktop: the "all" tab, and the most the collection is asked for. */
export const FEATURED_PRODUCTS_LIMIT = 10;

/** One row of a shelf's own tab. */
export const FEATURED_PER_CATEGORY = 5;

/**
 * How many of a shelf's products the choice is made from. Thirty were not enough: the snow chains'
 * thirty most expensive in DE were three SnowDrive models in many sizes; sixty also hold DAC and
 * the cheaper SnowDrive lines (measured 2026-11-29).
 */
const SHELF_CANDIDATES = 60;

/** Shelves the fallback never draws from (see above). */
export const FEATURED_SKIPPED_CATEGORIES: ReadonlySet<string> = new Set(["stresne-nosice"]);

/** The fallback decorates the homepage; a slow Saleor leaves the section out instead. */
const SHELF_DEADLINE_MS = 6_000;

export type FeaturedProduct = ProductListItemFragment;

export type FeaturedShelf = {
	/** The category's Slovak base slug from `@/config/categories`. */
	readonly slug: string;
	readonly products: readonly FeaturedProduct[];
};

export type FeaturedSelection =
	| { readonly source: "collection"; readonly products: readonly FeaturedProduct[] }
	| { readonly source: "shelves"; readonly shelves: readonly FeaturedShelf[] };

/**
 * What the featured section shows in this market, or `null` for no section. Never throws: a fault
 * is logged and the section is left out for that render; the cache remembers a fault for seconds
 * only (`@/lib/cache-fault`), so the next visitor asks again.
 */
export async function getFeaturedSelection(
	channel: string,
	offered: readonly string[],
): Promise<FeaturedSelection | null> {
	try {
		const collection = valueOrThrow(await readCollectionProducts(channel));
		if (collection.length > 0) {
			return { source: "collection", products: collection.slice(0, FEATURED_PRODUCTS_LIMIT) };
		}
		const slugs = categoriesFor("home")
			.map((category) => category.slug)
			.filter((slug) => offered.includes(slug) && !FEATURED_SKIPPED_CATEGORIES.has(slug));
		if (slugs.length === 0) return null;
		const shelves = valueOrThrow(await readShelfProducts(channel, slugs));
		return shelves.length > 0 ? { source: "shelves", shelves } : null;
	} catch (error) {
		console.warn(
			`[Homepage] featured products left out for ${channel}:`,
			error instanceof Error ? error.message : error,
		);
		return null;
	}
}

async function readCollectionProducts(channel: string): Promise<CachedRead<FeaturedProduct[]>> {
	"use cache";
	const locale = getLocaleFromChannel(channel);
	const lang = getLocaleConfigByLocale(locale).graphqlLanguageCode;
	applyCacheProfile(CACHE_PROFILES.collections, { channel, locale, slug: FEATURED_COLLECTION_SLUG });

	const result = await lookupBySlug(
		locale,
		(data: ProductListByCollectionQuery) => data.collection,
		(slugLang) =>
			executePublicGraphQL(ProductListByCollectionDocument, {
				variables: {
					slug: FEATURED_COLLECTION_SLUG,
					channel,
					lang,
					slugLang,
					first: FEATURED_PRODUCTS_LIMIT,
					sortBy: { field: ProductOrderField.Collection, direction: OrderDirection.Asc },
				},
				revalidate: 300,
			}),
	);
	if (!result.ok) return faulted(`featured collection unavailable: ${result.error.message}`);

	const products = result.data.collection?.products?.edges.map(({ node }) => node) ?? [];
	return answered(resolveExactLocaleProducts(products, locale).products);
}

/** The maker of a product, as its card names it. */
function brandOf(product: FeaturedProduct): string {
	const values = product.attributes.find((a) => a.attribute.slug === BRAND_ATTRIBUTE_SLUG)?.values;
	return values?.[0]?.name?.toLowerCase() ?? "";
}

/**
 * The shelves' products, cached like the market's assortment: for hours, under `sitemap:{channel}`,
 * which `/api/revalidate` expires on every catalogue event of the channel — a price, a stock change
 * or a new product reaches the homepage without a deploy.
 */
async function readShelfProducts(
	channel: string,
	slugs: readonly string[],
): Promise<CachedRead<FeaturedShelf[]>> {
	"use cache";
	cacheLife(CACHE_PROFILES.sitemap.cacheProfile);
	cacheTag(sitemapTag(channel));
	const locale = getLocaleFromChannel(channel);
	const lang = getLocaleConfigByLocale(locale).graphqlLanguageCode;

	const ids = await executePublicGraphQL(CategoriesBySlugDocument, {
		variables: { slugs: [...slugs], first: slugs.length, lang },
		revalidate: 0,
		retry: false,
		signal: AbortSignal.timeout(SHELF_DEADLINE_MS),
	});
	if (!ids.ok) return faulted(`homepage categories unavailable: ${ids.error.message}`);
	const idBySlug = new Map((ids.data.categories?.edges ?? []).map(({ node }) => [node.slug, node.id]));

	const shelves = await Promise.all(
		slugs.map(async (slug): Promise<FeaturedShelf | null> => {
			const id = idBySlug.get(slug);
			if (!id) return { slug, products: [] };
			const result = await executePublicGraphQL(ProductListPaginatedDocument, {
				variables: {
					channel,
					lang,
					first: SHELF_CANDIDATES,
					// Most expensive first: each maker's flagship before its spare parts and adapters.
					sortBy: { field: ProductOrderField.Price, direction: OrderDirection.Desc },
					filter: {
						categories: [id],
						attributes: [{ slug: BRAND_ATTRIBUTE_SLUG, values: [...HOMEPAGE_BRAND_SLUGS] }],
						stockAvailability: StockAvailability.InStock,
						isAvailable: true,
						isVisibleInListing: true,
					},
				},
				revalidate: 0,
				retry: false,
				signal: AbortSignal.timeout(SHELF_DEADLINE_MS),
			});
			if (!result.ok) return null;
			const localized = resolveExactLocaleProducts(
				result.data.products?.edges.map(({ node }) => node) ?? [],
				locale,
			).products.filter((product) => product.isAvailableForPurchase !== false);
			return {
				slug,
				products: pickAcrossBrands(localized, brandOf, (product) => product.name, FEATURED_PER_CATEGORY),
			};
		}),
	);
	// One shelf that could not be read must not be cached for hours as "this shelf is empty".
	if (shelves.some((shelf) => shelf === null)) return faulted("a homepage shelf could not be read");
	return answered(
		shelves.filter((shelf): shelf is FeaturedShelf => shelf !== null && shelf.products.length > 0),
	);
}
