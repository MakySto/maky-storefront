import { cacheLife, cacheTag } from "next/cache";
import { runDetached } from "@/lib/async/detached";
import { answered, faulted, settle, valueOrLastGood, valueOrThrow, type CachedRead } from "@/lib/cache-fault";
import { HomeCategoryImagesDocument, HomeHeroProductDocument } from "@/gql/graphql";
import { formatPrice, getLocaleConfigByLocale, getLocaleFromChannel } from "@/config/locale";
import { categoriesFor } from "@/config/categories";
import { CACHE_PROFILES, buildTag } from "@/lib/cache-manifest";
import { executePublicGraphQL } from "@/lib/graphql";
import { productHref } from "@/lib/product-url";
import { resolveExactLocaleProduct } from "@/lib/saleor/exact-locale";
import { publishableProductImage } from "@/lib/product-image";
import { CHANNEL_MAP } from "@/lib/channel-map";

/**
 * What the homepage shows from Saleor besides the featured collection and the scenery: each
 * category's own image (the tile's fallback when no scenery photo is set for it) and the product
 * the hero photo shows. Both are read-only and cached like the pages they sit beside, under the
 * tags the existing `/api/revalidate` events already expire, so a change in Saleor reaches the
 * homepage without a deploy.
 */

/** Category slug (the Slovak base slug from `@/config/categories`) → photo URL. */
export type CategoryImages = Readonly<Record<string, string>>;

/**
 * The channel a category's product photo is taken from when the category has none of its own.
 * Photos are the same in every market, and the shelves' products are listed in the Slovak
 * channel (as for the scenery, `lib/homepage/scenery.ts`).
 */
const PHOTO_SOURCE_CHANNEL = CHANNEL_MAP.sk.saleorSlug;

/**
 * Photos decorate; they never hold the page up. One attempt with a deadline instead of the
 * transport's 1 + 2 + 4 s retry ladder, as for the product page's market presence query.
 */
const PHOTO_DEADLINE_MS = 1_500;

/**
 * A fault THROWS to the caller: a tile without a photo still names its category and links to it,
 * and nothing is invented in its place. Inside the cache it is a value that is remembered for seconds
 * only, see `@/lib/cache-fault`.
 */
export async function getHomeCategoryImages(
	channel: string,
	missing?: readonly string[],
): Promise<CategoryImages> {
	// Saleor resolves the first product for each requested shelf. Skip shelves already
	// illustrated by scenery, and use the same key regardless of a market's tile order.
	const slugs = categoriesFor("home")
		.map(({ slug }) => slug)
		.filter((slug) => !missing || missing.includes(slug));
	if (!slugs.length) return {};
	return valueOrLastGood(
		`home-category-images:${channel}:${slugs.join(",")}`,
		await readHomeCategoryImages(channel, slugs),
	);
}

async function readHomeCategoryImages(channel: string, slugs: string[]): Promise<CachedRead<CategoryImages>> {
	"use cache";
	const locale = getLocaleFromChannel(channel);

	// A category event (a new photo included) expires `category:{channel}:{locale}:{slug}`.
	cacheLife(CACHE_PROFILES.categories.cacheProfile);
	for (const slug of slugs) cacheTag(buildTag(CACHE_PROFILES.categories, { channel, locale, slug }));

	return settle(() => sharedCategoryImages(slugs));
}

// Only this public, fixed-source query is identical across markets. Share the work
// while it runs, not the result: each caller keeps its own tags and fault lifetime.
const pendingPhotos = new Map<string, Promise<CategoryImages>>();

function sharedCategoryImages(slugs: string[]): Promise<CategoryImages> {
	const key = slugs.join(",");
	const pending = pendingPhotos.get(key);
	if (pending) return pending;
	const load = runDetached(() => loadCategoryImages(slugs)).finally(() => pendingPhotos.delete(key));
	pendingPhotos.set(key, load);
	return load;
}

async function loadCategoryImages(slugs: string[]): Promise<CategoryImages> {
	const result = await executePublicGraphQL(HomeCategoryImagesDocument, {
		variables: { slugs, channel: PHOTO_SOURCE_CHANNEL },
		revalidate: 0,
		retry: false,
		signal: AbortSignal.timeout(PHOTO_DEADLINE_MS),
	});
	if (!result.ok) throw new Error(`[Homepage] category images unavailable: ${result.error.message}`);
	if (!result.data.categories) throw new Error("[Homepage] category images unavailable: missing categories");

	const images: Record<string, string> = {};
	for (const { node } of result.data.categories.edges) {
		// The category's own picture first; else one of its products' stored photos, never a
		// grey "no image" placeholder.
		const own = node.backgroundImage?.url;
		const product = publishableProductImage(node.products?.edges[0]?.node.thumbnail?.url);
		const url = own || product;
		if (url) images[node.slug] = url;
	}
	return images;
}

/**
 * The product the hero photo shows, as this market sells it: the floating card over the photo.
 *
 * The photo itself is scenery (`getScenery`), chosen for the market (`heroSceneFor`); this is the
 * label, for the product of that photo (`productId`, from `HERO_SCENERY`). It
 * goes through the same exact-locale check as every product card, so a market where the product
 * is not fully translated — or not sold — gets the photo without a card. Chosen by id, never slug:
 * a product's slug changes whenever the catalogue renames it, its id does not.
 */
export type HeroShowcase = {
	product: {
		name: string;
		href: string;
		price: string | null;
		image: string | null;
		/** The product's category in this market's words — "Strešné boxy". */
		category: string | null;
	} | null;
};

export async function getHeroShowcase(channel: string, productId: string): Promise<HeroShowcase | null> {
	return valueOrThrow(await readHeroShowcase(channel, productId));
}

/** Start the optional card without waiting for its parent to translate the hero. */
export async function getHeroShowcaseOrNone(
	channel: string,
	productId: string,
): Promise<HeroShowcase | null> {
	try {
		return await getHeroShowcase(channel, productId);
	} catch (error) {
		console.warn(
			`[Homepage] hero card left out for ${channel}:`,
			error instanceof Error ? error.message : error,
		);
		return null;
	}
}

async function readHeroShowcase(
	channel: string,
	productId: string,
): Promise<CachedRead<HeroShowcase | null>> {
	"use cache";
	const locale = getLocaleFromChannel(channel);
	const lang = getLocaleConfigByLocale(locale).graphqlLanguageCode;
	cacheLife(CACHE_PROFILES.products.cacheProfile);

	const result = await executePublicGraphQL(HomeHeroProductDocument, {
		variables: { id: productId, channel, lang },
		revalidate: 0,
		retry: false,
		signal: AbortSignal.timeout(PHOTO_DEADLINE_MS),
	});
	if (!result.ok) return faulted(`[Homepage] hero product unavailable: ${result.error.message}`);

	const product = result.data.product;
	if (!product) return answered(null);
	// The product's own event (a new photo, a price, a rename) expires this entry too.
	cacheTag(buildTag(CACHE_PROFILES.products, { channel, locale, slug: product.slug }));

	const localized = resolveExactLocaleProduct(product, locale);
	const gross = localized?.pricing?.priceRange?.start?.gross;
	return answered({
		product: localized
			? {
					name: localized.name,
					href: productHref(channel, localized.slug),
					price: gross ? formatPrice(gross.amount, gross.currency, locale) : null,
					image: publishableProductImage(localized.thumbnail?.url) ?? null,
					category: localized.category?.name ?? null,
				}
			: null,
	});
}
