import { cacheLife, cacheTag } from "next/cache";
import {
	CategoriesBySlugDocument,
	HomepageShelfDocument,
	OrderDirection,
	ProductListByCollectionDocument,
	ProductOrderField,
	StockAvailability,
	type ProductListByCollectionQuery,
	type ProductListItemFragment,
} from "@/gql/graphql";
import { categoriesFor } from "@/config/categories";
import { getLocaleConfigByLocale, getLocaleFromChannel } from "@/config/locale";
import { HOMEPAGE_BRAND_SLUGS } from "@/lib/brands/catalog";
import {
	answered,
	faultedDecoration,
	rememberBriefly,
	valueOrThrow,
	type CachedRead,
} from "@/lib/cache-fault";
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

/**
 * The fallback decorates the homepage; a slow Saleor leaves a shelf out instead. Each shelf's read
 * has this deadline, and no further shelf is started once the reads together have taken
 * `SHELVES_BUDGET_MS`: a partial selection is retried after a short revalidation.
 */
const SHELF_DEADLINE_MS = 5_000;
const SHELVES_BUDGET_MS = 8_000;

export type FeaturedProduct = ProductListItemFragment;

export type FeaturedShelf = {
	/** The category's Slovak base slug from `@/config/categories`. */
	readonly slug: string;
	readonly products: readonly FeaturedProduct[];
};

export type FeaturedSelection =
	| { readonly source: "collection"; readonly products: readonly FeaturedProduct[] }
	| { readonly source: "shelves"; readonly shelves: readonly FeaturedShelf[] };

/** The shelves the fallback draws from in a market that offers these homepage categories, in the menu's order. */
export function featuredShelfSlugs(offered: readonly string[]): string[] {
	return categoriesFor("home")
		.map((category) => category.slug)
		.filter((slug) => offered.includes(slug) && !FEATURED_SKIPPED_CATEGORIES.has(slug));
}

/**
 * What the featured section shows in this market, or `null` for no section. Never throws: a fault
 * of the collection or of the category ids is logged and the section is left out for that render, a
 * fault of one shelf leaves that shelf out; the cache remembers a fault for seconds only
 * (`@/lib/cache-fault`), so a later visitor asks again.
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
		const slugs = featuredShelfSlugs(offered);
		if (slugs.length === 0) return null;
		const shelves = valueOrThrow(await readShelves(channel, slugs));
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

	// One deadline for both lookups and no retry ladder: a collection that cannot be read used to hold the
	// section back for 15 s per attempt, four attempts.
	const signal = AbortSignal.timeout(SHELF_DEADLINE_MS);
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
				retry: false,
				signal,
			}),
	);
	if (!result.ok) return faultedDecoration(`featured collection unavailable: ${result.error.message}`);

	const products = result.data.collection?.products?.edges.map(({ node }) => node) ?? [];
	return answered(resolveExactLocaleProducts(products, locale).products);
}

/** The maker of a product, as its card names it. */
function brandOf(product: FeaturedProduct): string {
	const values = product.attributes.find((a) => a.attribute.slug === BRAND_ATTRIBUTE_SLUG)?.values;
	return values?.[0]?.name?.toLowerCase() ?? "";
}

/**
 * The shelves, one Saleor query at a time.
 *
 * The first render after a cold cache used to send all six shelf queries at once, which took every
 * slot of the process's Saleor queue (`lib/graphql.ts`, six) for as long as the slowest took, and a
 * fault on one shelf sent all six again a few seconds later (a fault is remembered for seconds,
 * `@/lib/cache-fault`). Now each shelf is a cache entry of its own: a shelf that answered is kept for
 * hours whatever happens to the others, a shelf that could not be read is left out of this render
 * and asked for again on its own, and a homepage never holds more than one slot. The shelves stream
 * in behind the section's skeleton, so reading them one after another costs no visitor a blank page.
 *
 * Cache the time-bounded selection too. Otherwise the cold warming pass can stop after e.g. four
 * shelves, while the final prerender flies through those four cache hits and asks for a fifth
 * key that was never warmed. Next discards the entire section on that unexpected miss. The
 * outer read inherits tags and lifetimes from its children, including a failed shelf's backoff.
 */
async function readShelves(channel: string, slugs: readonly string[]): Promise<CachedRead<FeaturedShelf[]>> {
	"use cache";
	const categories = await readShelfCategoryIds(channel, slugs);
	if (!categories.ok) return categories;
	const ids = categories.value;
	const started = performance.now();
	const shelves: FeaturedShelf[] = [];
	const missed: string[] = [];
	for (const slug of slugs) {
		const id = ids[slug];
		if (!id) continue;
		if (performance.now() - started > SHELVES_BUDGET_MS) {
			// Retry an incomplete selection soon. Each already attempted shelf keeps its own
			// cache lifetime, so the next pass only needs Saleor for the unvisited shelves.
			rememberBriefly();
			missed.push(`${slug} (out of time)`);
			continue;
		}
		const shelf = await readShelf(channel, slug, id);
		if (!shelf.ok) missed.push(`${slug} (${shelf.message})`);
		else if (shelf.value.length > 0) shelves.push({ slug, products: shelf.value });
	}
	if (missed.length > 0) {
		console.warn(`[Homepage] featured shelves left out for ${channel}: ${missed.join(", ")}`);
	}
	return answered(shelves);
}

/**
 * The ids of the homepage's categories, cached like the market's assortment: for hours, under
 * `sitemap:{channel}`, which `/api/revalidate` expires on every catalogue event of the channel.
 */
async function readShelfCategoryIds(
	channel: string,
	slugs: readonly string[],
): Promise<CachedRead<Record<string, string>>> {
	"use cache";
	cacheLife(CACHE_PROFILES.sitemap.cacheProfile);
	cacheTag(sitemapTag(channel));
	const lang = getLocaleConfigByLocale(getLocaleFromChannel(channel)).graphqlLanguageCode;

	const result = await executePublicGraphQL(CategoriesBySlugDocument, {
		variables: { slugs: [...slugs], first: slugs.length, lang },
		revalidate: 0,
		retry: false,
		signal: AbortSignal.timeout(SHELF_DEADLINE_MS),
	});
	if (!result.ok) return faultedDecoration(`homepage categories unavailable: ${result.error.message}`);
	return answered(
		Object.fromEntries((result.data.categories?.edges ?? []).map(({ node }) => [node.slug, node.id])),
	);
}

/**
 * One shelf's products, cached for hours under `sitemap:{channel}` like the rest of the market's
 * catalogue reads: a price, a stock change or a new product reaches the homepage without a deploy.
 */
async function readShelf(
	channel: string,
	slug: string,
	categoryId: string,
): Promise<CachedRead<FeaturedProduct[]>> {
	"use cache";
	cacheLife(CACHE_PROFILES.sitemap.cacheProfile);
	cacheTag(sitemapTag(channel));
	const locale = getLocaleFromChannel(channel);
	const lang = getLocaleConfigByLocale(locale).graphqlLanguageCode;

	const result = await executePublicGraphQL(HomepageShelfDocument, {
		variables: {
			channel,
			lang,
			first: SHELF_CANDIDATES,
			// Most expensive first: each maker's flagship before its spare parts and adapters.
			sortBy: { field: ProductOrderField.Price, direction: OrderDirection.Desc },
			filter: {
				categories: [categoryId],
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
	if (!result.ok) return faultedDecoration(`shelf ${slug} unavailable: ${result.error.message}`);
	const localized = resolveExactLocaleProducts(
		result.data.products?.edges.map(({ node }) => node) ?? [],
		locale,
	).products.filter((product) => product.isAvailableForPurchase !== false);
	return answered(pickAcrossBrands(localized, brandOf, (product) => product.name, FEATURED_PER_CATEGORY));
}
