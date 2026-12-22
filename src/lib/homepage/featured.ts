import {
	CategoriesBySlugDocument,
	HomepageShelfDocument,
	LanguageCodeEnum,
	OrderDirection,
	ProductListByCollectionDocument,
	ProductOrderField,
	StockAvailability,
	type ProductListByCollectionQuery,
} from "@/gql/graphql";
import { categoriesFor } from "@/config/categories";
import { getLocaleConfigByLocale, getLocaleFromChannel } from "@/config/locale";
import { HOMEPAGE_BRAND_SLUGS } from "@/lib/brands/catalog";
import { answered, faultedDecoration, valueOrThrow, type CachedRead } from "@/lib/cache-fault";
import { CACHE_PROFILES, applyCacheProfile } from "@/lib/cache-manifest";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { executePublicGraphQL } from "@/lib/graphql";
import { BRAND_ATTRIBUTE_SLUG } from "@/lib/listing/facet-params";
import { resolveExactLocaleProducts } from "@/lib/saleor/exact-locale";
import { lookupBySlug } from "@/lib/saleor/slug-lookup";
import { pickAcrossBrands } from "./featured-groups";
import {
	FEATURED_SKIPPED_CATEGORIES,
	categoryIds,
	fillShelves,
	isShelfKept,
	noteHomepageVisit,
	readShelf,
	shelfReadAt,
	startShelfKeeper,
	type CategoryIds,
	type FeaturedProduct,
	type ShelfAnswer,
} from "./shelf-store";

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

/**
 * The fallback decorates the homepage; a slow Saleor leaves a shelf out instead. Each shelf's read
 * has this deadline, and no further shelf is started once the reads together have taken
 * `SHELVES_BUDGET_MS`: the next visitor, or the keeper before him, asks for the rest.
 */
const SHELF_DEADLINE_MS = 5_000;
const SHELVES_BUDGET_MS = 8_000;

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
 * of the collection is logged and the section is left out for that render, a fault of a shelf leaves that
 * shelf out. Both are remembered for two minutes, so a later visitor asks again.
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
		const shelves = await readShelves(channel, slugs);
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
 * The market's shelves for one visitor: what the process keeps (`./shelf-store.ts`), and one Saleor query
 * after another for what it does not. A shelf that cannot be read is left out and the others are shown, and a
 * homepage never holds more than one of the process's Saleor slots.
 *
 * Only at request time: the store is read by the clock, which a prerender may not do. The page renders the
 * section behind `connection()` wherever there are shelves.
 */
async function readShelves(channel: string, slugs: readonly string[]): Promise<FeaturedShelf[]> {
	noteHomepageVisit(channel, slugs);
	const started = performance.now();
	const shelves: FeaturedShelf[] = [];
	const missed: string[] = [];
	for (const slug of slugs) {
		if (!isShelfKept(channel, slug) && performance.now() - started > SHELVES_BUDGET_MS) {
			missed.push(`${slug} (out of time)`);
			continue;
		}
		const shelf = await readShelf(channel, slug, readShelfFromSaleor);
		if (!shelf.ok) missed.push(`${slug} (${shelf.message})`);
		else shelves.push({ slug, products: shelf.value });
	}
	if (missed.length > 0) {
		console.warn(`[Homepage] featured shelves left out for ${channel}: ${missed.join(", ")}`);
	}
	return withoutMoved(channel, shelves).filter((shelf) => shelf.products.length > 0);
}

/**
 * Each product on one shelf only. Saleor has a product in one category, so where two shelves show it, it has
 * moved and the shelf read last knows where to; the other still has its old price, and its old address if that
 * changed too. A notice that names neither the old address nor the product's id cannot expire that shelf.
 */
function withoutMoved(channel: string, shelves: readonly FeaturedShelf[]): FeaturedShelf[] {
	const readAt = new Map(shelves.map(({ slug }) => [slug, shelfReadAt(channel, slug)]));
	const home = new Map<string, string>();
	for (const { slug, products } of shelves)
		for (const { id } of products) {
			const other = home.get(id);
			if (other === undefined || readAt.get(slug)! > readAt.get(other)!) home.set(id, slug);
		}
	return shelves.map(({ slug, products }) => ({
		slug,
		products: products.filter(({ id }) => home.get(id) === slug),
	}));
}

/** Every shelf the homepage could show, offered in the market or not. */
const ALL_SHELVES = () => featuredShelfSlugs(categoriesFor("home").map((category) => category.slug));

/**
 * Reads the shelves of these markets before their first visitor, one query after another; a market that does
 * not sell a category answers with an empty shelf. Stops at the first failure: a Saleor that is struggling
 * right after a restart is not asked sixty times. The keeper takes over then, as for homepages somebody has
 * just opened: one read, and a pause after each that fails.
 */
export async function prewarmFeaturedShelves(markets: readonly string[]): Promise<void> {
	const started = Date.now();
	let filled = 0;
	const channels = markets.flatMap((market) => CHANNEL_MAP[market]?.saleorSlug ?? []);
	for (const [index, channel] of channels.entries()) {
		const result = await fillShelves(channel, ALL_SHELVES(), readShelfFromSaleor);
		if (!result.ok) {
			for (const left of channels.slice(index)) noteHomepageVisit(left, ALL_SHELVES());
			throw new Error(`${channel}: ${result.message}`);
		}
		filled += result.value;
	}
	console.log(`[homepage-shelves] ${markets.join(",")}: ${filled} read in ${Date.now() - started} ms`);
}

/** Reads every kept shelf again before it runs out (`./shelf-store.ts`). */
export const keepFeaturedShelves = () => startShelfKeeper(readShelfFromSaleor);

async function readCategoryIds(): Promise<CachedRead<CategoryIds>> {
	const slugs = ALL_SHELVES();
	const result = await executePublicGraphQL(CategoriesBySlugDocument, {
		variables: { slugs, first: slugs.length, lang: LanguageCodeEnum.Sk },
		revalidate: 0,
		retry: false,
		signal: AbortSignal.timeout(SHELF_DEADLINE_MS),
	});
	if (!result.ok) return { ok: false, message: `homepage categories unavailable: ${result.error.message}` };
	// Shared by all markets for an hour: taken for "no categories", it would empty every homepage.
	if (!result.data.categories) return { ok: false, message: "homepage categories unavailable: no list" };
	return answered(Object.fromEntries(result.data.categories.edges.map(({ node }) => [node.slug, node.id])));
}

/** One shelf's products as Saleor holds them now. Never throws for a fault, and never calls one an empty shelf. */
async function readShelfFromSaleor(channel: string, slug: string): Promise<CachedRead<ShelfAnswer>> {
	const ids = await categoryIds(readCategoryIds);
	if (!ids.ok) return ids;
	const categoryId = ids.value[slug];
	if (!categoryId)
		return answered({ products: [], candidates: new Set(), ids: new Set(), categories: new Set() });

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
	if (!result.ok) return { ok: false, message: `shelf ${slug} unavailable: ${result.error.message}` };
	if (!result.data.products) return { ok: false, message: `shelf ${slug} unavailable: no product list` };

	const nodes = result.data.products.edges.map(({ node }) => node);
	const localized = resolveExactLocaleProducts(nodes, locale).products.filter(
		(product) => product.isAvailableForPurchase !== false,
	);
	return answered({
		products: pickAcrossBrands(localized, brandOf, (product) => product.name, FEATURED_PER_CATEGORY),
		candidates: new Set(nodes.map((node) => node.slug)),
		ids: new Set(nodes.map((node) => node.id)),
		categories: new Set(nodes.flatMap((node) => (node.category ? [node.category.slug] : []))),
	});
}
