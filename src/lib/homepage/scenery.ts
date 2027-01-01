import { cacheLife, cacheTag } from "next/cache";
import { answered, faulted, valueOrLastGood, type CachedRead } from "@/lib/cache-fault";
import { HomeImageryDocument } from "@/gql/graphql";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { photoAddresses } from "@/lib/gallery-photos";
import { executePublicGraphQL } from "@/lib/graphql";
import { publishableProductImage } from "@/lib/product-image";
import { getCmsScenery, type CmsScenery, type CmsSceneryPhoto } from "@/lib/cms/scenery";
import {
	ADVICE_SCENERY,
	BANNER_SCENERY,
	HERO_SCENERY,
	TILE_SCENERY,
	WINTER_BAND_SCENERY,
	sceneryPlacements,
	sceneryProductIds,
	type HeroSceneKey,
	type SceneryPhoto,
} from "@/config/storefront-imagery";

/** A photo ready to paint: its URL, where its subject sits (wide and tall), and whose it is. */
export type SceneryImage = {
	readonly url: string;
	readonly position: string;
	readonly mobilePosition: string;
	/**
	 * `saleor`: a product photo from the shop's own galleries, configured in code.
	 * `cms`: the owner's photo from Payload — an illustration, which never names a product as
	 * being "in the photo".
	 */
	readonly source: "saleor" | "cms";
};

export type Scenery = {
	/**
	 * The owner's hero for this market, published in Payload. It wins over every configured photo; without
	 * it the market's own configured photo is taken from `heroes` (`heroImage`).
	 */
	readonly hero: SceneryImage | null;
	/** The configured hero photos, by the choice `heroSceneFor` makes for a market. */
	readonly heroes: Readonly<Partial<Record<HeroSceneKey, SceneryImage>>>;
	readonly advice: SceneryImage | null;
	/** The chain on a tyre, beside the winter band's rims. */
	readonly winterBand: SceneryImage | null;
	/** By category base slug. */
	readonly tiles: Readonly<Record<string, SceneryImage>>;
	/** By category base slug. */
	readonly banners: Readonly<Record<string, SceneryImage>>;
};

/**
 * Where the photos are read from. Images are not per market — a photo is the same in every
 * channel — and the products they belong to are listed in the Slovak channel, so the scenery is
 * the same in every market even where the product itself is not sold.
 */
const SOURCE_CHANNEL = CHANNEL_MAP.sk.saleorSlug;

/** Scenery decorates; it never holds a page up. One attempt with a deadline. */
const SCENERY_DEADLINE_MS = 2_000;

/** The cache tag for every scenery answer, expired by a deploy or by hand. */
export const SCENERY_CACHE_TAG = "scenery";

/**
 * The configured scenery photos, resolved to their stored files.
 *
 * Cached for hours: the configuration is code, and a photo that disappears from a gallery is
 * rare enough that serving its old URL for an hour is the right trade against a Saleor request
 * per render. A fault throws to the caller, so it is never taken for "no photos"; inside the cache
 * it is a value that is remembered for seconds only, see `@/lib/cache-fault`.
 */
export async function getScenery(): Promise<Scenery> {
	return valueOrLastGood("scenery", await readScenery());
}

async function readScenery(): Promise<CachedRead<Scenery>> {
	"use cache";
	cacheLife("hours");
	cacheTag(SCENERY_CACHE_TAG);

	const result = await executePublicGraphQL(HomeImageryDocument, {
		variables: { ids: sceneryProductIds(), channel: SOURCE_CHANNEL },
		revalidate: 3600,
		retry: false,
		signal: AbortSignal.timeout(SCENERY_DEADLINE_MS),
	});
	if (!result.ok) return faulted(`[Scenery] photos unavailable: ${result.error.message}`);

	const { urls, moved } = sceneryUrls((result.data.products?.edges ?? []).map(({ node }) => node));
	if (moved.length) console.warn(`[Scenery] configured photos under a new id: ${moved.join(", ")}`);
	const gone = missingPhotos(urls);
	if (gone.length) console.warn(`[Scenery] configured photos gone from Saleor: ${gone.join(", ")}`);
	return answered(resolveScenery(urls));
}

type SceneryProduct = {
	readonly id: string;
	readonly media?:
		| readonly {
				readonly id: string;
				readonly url: string;
				readonly metadata?: readonly { key: string; value: string }[] | null;
		  }[]
		| null;
};

/**
 * The stored files by the configured `<product>/<media>`. A configured photo whose media row is gone is taken
 * from the row of the same product that carries its `sourceUrl`: CFM put a better file in, and the photograph
 * is the same. `moved` says which, for the log, so that somebody writes the new id into the configuration.
 */
export function sceneryUrls(products: readonly SceneryProduct[]): {
	urls: Map<string, string>;
	moved: string[];
} {
	const urls = new Map<string, string>();
	const bySource = new Map<string, { id: string; url: string }>();
	for (const product of products) {
		for (const media of product.media ?? []) {
			const url = publishableProductImage(media.url);
			if (!url) continue;
			urls.set(`${product.id}/${media.id}`, url);
			const { source, aliases } = photoAddresses(media.metadata);
			for (const address of source ? [source, ...aliases] : aliases) {
				const key = `${product.id}/${address}`;
				if (address === source || !bySource.has(key)) bySource.set(key, { id: media.id, url });
			}
		}
	}
	const moved: string[] = [];
	for (const { placement, photo } of sceneryPlacements()) {
		const key = `${photo.productId}/${photo.mediaId}`;
		const successor = photo.sourceUrl ? bySource.get(`${photo.productId}/${photo.sourceUrl}`) : undefined;
		if (!successor || urls.has(key)) continue;
		urls.set(key, successor.url);
		moved.push(`${placement} ${atob(photo.productId)}/${atob(photo.mediaId)} -> ${atob(successor.id)}`);
	}
	return { urls, moved };
}

/**
 * The placements whose configured photo Saleor no longer has: `<placement> <product>/<media>`. Such a placement
 * falls back in silence, so this line in the log is how anybody learns that the configuration needs a new id.
 */
export function missingPhotos(urls: ReadonlyMap<string, string>): string[] {
	return sceneryPlacements()
		.filter(({ photo }) => !urls.has(`${photo.productId}/${photo.mediaId}`))
		.map(({ placement, photo }) => `${placement} ${atob(photo.productId)}/${atob(photo.mediaId)}`);
}

/** Pure half of `getScenery`, exported for the test: configuration + stored files → scenery. */
export function resolveScenery(urls: ReadonlyMap<string, string>): Scenery {
	const image = (photo: SceneryPhoto | undefined): SceneryImage | null => {
		if (!photo) return null;
		const url = urls.get(`${photo.productId}/${photo.mediaId}`);
		if (!url) return null;
		const position = photo.position ?? "50% 50%";
		return { url, position, mobilePosition: photo.mobilePosition ?? position, source: "saleor" };
	};
	const bySlug = (config: Readonly<Partial<Record<string, SceneryPhoto>>>) => {
		const out: Record<string, SceneryImage> = {};
		for (const [slug, photo] of Object.entries(config)) {
			const resolved = image(photo);
			if (resolved) out[slug] = resolved;
		}
		return out;
	};
	const heroes: Partial<Record<HeroSceneKey, SceneryImage>> = {};
	for (const [key, hero] of Object.entries(HERO_SCENERY) as [
		HeroSceneKey,
		(typeof HERO_SCENERY)[HeroSceneKey],
	][]) {
		const resolved = image(hero.photo);
		if (resolved) heroes[key] = resolved;
	}
	return {
		// The owner's hero is per market and comes from Payload (`mergeScenery`); the configured ones
		// are the same in every market and wait in `heroes` for the market's choice.
		hero: null,
		heroes,
		advice: image(ADVICE_SCENERY),
		winterBand: image(WINTER_BAND_SCENERY),
		tiles: bySlug(TILE_SCENERY),
		banners: bySlug(BANNER_SCENERY),
	};
}

/**
 * The market's chosen hero, or the other configured one while the chosen photo is gone from Saleor (a gallery
 * cleaned up, a file replaced by a new media row): the hero is always a photograph (owner, 2026-12-07). The
 * whole scene changes with the key (photo, grade, the product the card names), so the card never says "in the
 * photo" about a product that is not.
 */
export function heroWithPhoto(scenery: Scenery | null, key: HeroSceneKey): HeroSceneKey {
	if (!scenery || scenery.heroes[key]) return key;
	return (Object.keys(scenery.heroes) as HeroSceneKey[])[0] ?? key;
}

/**
 * The photo behind this market's hero: the owner's from Payload where one is published, else the
 * configured photo of the market's choice (`heroSceneFor`). `null` — the hero's own ground, no photo.
 */
export function heroImage(scenery: Scenery | null, key: HeroSceneKey | null): SceneryImage | null {
	if (scenery?.hero) return scenery.hero;
	return key ? scenery?.heroes[key] ?? null : null;
}

/**
 * The scenery for one market: the owner's photos from Payload where published for a placement
 * (`getCmsScenery`), the configured Saleor photos everywhere else. Never throws — a fault in
 * either source leaves the other, and both failing answers `null`.
 */
export async function getSceneryOrNone(channel: string): Promise<Scenery | null> {
	const [saleor, cms] = await Promise.all([
		getScenery().catch((error: unknown) => {
			console.warn("[Scenery] Saleor photos left out:", error instanceof Error ? error.message : error);
			return null;
		}),
		getCmsScenery(channel).catch((error: unknown) => {
			console.warn("[Scenery] CMS photos left out:", error instanceof Error ? error.message : error);
			return null;
		}),
	]);
	return mergeScenery(saleor, cms);
}

/**
 * Pure, exported for the test: a CMS photo replaces the Saleor one for its placement.
 *
 * A CMS photo is cropped around the editor's focal point: the one set for the placement, where there is
 * one, else the picture's own (`CmsSceneryPhoto`).
 */
export function mergeScenery(saleor: Scenery | null, cms: CmsScenery | null): Scenery | null {
	if (!saleor && !cms) return null;
	const fromCms = (photo: CmsSceneryPhoto): SceneryImage => ({
		url: photo.url,
		position: photo.position,
		mobilePosition: photo.mobilePosition,
		source: "cms",
	});
	const bySlug = (
		base: Readonly<Record<string, SceneryImage>>,
		extra: Readonly<Record<string, CmsSceneryPhoto>>,
	) => ({
		...base,
		...Object.fromEntries(Object.entries(extra).map(([slug, photo]) => [slug, fromCms(photo)])),
	});
	return {
		hero: cms?.hero ? fromCms(cms.hero) : null,
		heroes: saleor?.heroes ?? {},
		advice: cms?.advice ? fromCms(cms.advice) : saleor?.advice ?? null,
		winterBand: saleor?.winterBand ?? null,
		tiles: bySlug(saleor?.tiles ?? {}, cms?.tiles ?? {}),
		banners: bySlug(saleor?.banners ?? {}, cms?.banners ?? {}),
	};
}
