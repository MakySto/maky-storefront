/**
 * The scenery photos: the homepage hero, the homepage category tiles and the category banners.
 *
 * These are the shop's own product photos from Saleor, chosen by id (a product's slug changes
 * whenever the catalogue renames it; its id and its media ids do not). The owner approved the
 * Thule photos in Saleor for the homepage, hero included, on 2026-09-24; where no Thule photo
 * shows a category, the Menabo or Carcamp photo from the same shelf does.
 *
 * They are the FALLBACK. The owner's banner set is to be managed in Payload
 * (`src/lib/cms/scenery.ts`), and an image published there for a placement wins over the entry
 * here. A placement with neither falls back once more, to the category's own Saleor image.
 *
 * `position` is the CSS object-position of the subject — the car and what is on its roof — so a
 * wide crop of a square photo keeps the part that explains the category. `mobilePosition` is the
 * same for the tall phone crop, when it differs.
 */

export type SceneryPhoto = {
	readonly productId: string;
	readonly mediaId: string;
	/**
	 * The photo's `cfm_source_url`, where CFM has written one. CFM puts a better file in as a new media row with
	 * a new id, which carries this address as today's or as a previous one, so the photo is still found by it
	 * (`sceneryUrls`).
	 */
	readonly sourceUrl?: string;
	readonly position?: string;
	readonly mobilePosition?: string;
};

/**
 * Which hero photo a market gets (`lib/homepage/hero-choice.ts`). Every market gets a photograph
 * across the whole hero, never a product cut-out (owner, 2026-12-07: the USA and Canada get the same
 * photo as the EU markets). The card naming the product over it appears only where the market sells
 * that product (`getHeroShowcase`).
 *
 * - `roofBox` — a market that sells the roof boxes (Slovakia), and every market out of the chain season;
 * - `winter` — from November to March, every market that does not sell the boxes.
 */
export type HeroSceneKey = "roofBox" | "winter";

export type HeroScenery = {
	readonly photo: SceneryPhoto;
	/**
	 * `scene` — a photograph across the whole hero, the words over its darker left (the approved hero).
	 * `cutout` — the product on its own white studio ground: the hero turns light and the product stands
	 * to the right of the words. For a market whose shelf has no photograph of the product in use.
	 */
	readonly kind: "scene" | "cutout";
	/**
	 * The photo shows this very product (it comes from the product's own gallery), so the floating
	 * card over it may say "Na fotke". A photo that only illustrates would get a recommendation card
	 * without that claim, or none. A cut-out never gets the card: it is the product already.
	 */
	readonly showsProduct: boolean;
	/** The late-light grade of the approved hero. Off for snow, which a warm grade turns yellow. */
	readonly warm: boolean;
};

export const HERO_SCENERY: Readonly<Record<HeroSceneKey, HeroScenery>> = {
	/** Thule Motion 3 L Black Glossy on a dark SUV, mist over the mountains (product 302). */
	roofBox: {
		photo: {
			productId: "UHJvZHVjdDozMDI=",
			mediaId: "UHJvZHVjdE1lZGlhOjc5OA==",
			// The right-hand scene is capped at 80rem. Keep the roof box above the
			// product caption and below the edge of the wide panorama.
			position: "50% 60%",
			mobilePosition: "50% 62%",
		},
		kind: "scene",
		showsProduct: true,
		warm: true,
	},
	/**
	 * A black SUV under snowy peaks, from the gallery of the SnowDrive Pilot-Pro XL chains (product
	 * 30317, media 148666), sold in all ten markets of the chain shelf. The chains are on the front
	 * wheel, so the crop keeps that wheel in view: the card beside the photo names the chains as being
	 * "in the photo". The file is square (1 394 px), so a wide desktop hero shows a band of about a third
	 * of its height: at 1 440 px the band runs from the roof to the wheels, at 1 920 px from the doors to
	 * the wheels. The crop of the preview of 2026-11-28 (42 %) showed the peaks and the roof and left the
	 * wheels out (live check, 2026-12-06).
	 */
	winter: {
		photo: {
			productId: "UHJvZHVjdDozMDMxNw==",
			mediaId: "UHJvZHVjdE1lZGlhOjE0ODY2Ng==",
			sourceUrl:
				"https://carfitmanager.com/media/filer_public/filer_public/3e/76/3e765ec6-c7dd-4c51-bf2e-093cc28df8aa/16280-a-01.webp",
			position: "50% 76%",
			mobilePosition: "50% 70%",
		},
		kind: "scene",
		showsProduct: true,
		warm: false,
	},
};

/**
 * The photo of the homepage's winter band (`WinterChainsBand`): a chain on a tyre, close up, from the
 * same SnowDrive gallery as the winter hero (product 30317, media 148672).
 */
export const WINTER_BAND_SCENERY: SceneryPhoto = {
	productId: "UHJvZHVjdDozMDMxNw==",
	mediaId: "UHJvZHVjdE1lZGlhOjE0ODY3Mg==",
	sourceUrl:
		"https://carfitmanager.com/media/filer_public/filer_public/0e/b6/0eb6222f-297b-4bf8-bd7d-9825a8272913/16280-s-08.webp",
	position: "50% 50%",
};

/**
 * Homepage category tiles, by the category's base slug. A slug missing here shows the category's
 * own Saleor image (a product cut-out) until a photo is published for it.
 */
export const TILE_SCENERY: Readonly<Partial<Record<string, SceneryPhoto>>> = {
	// Thule Force 3 in a forest, a family packing beside the car (product 436).
	"stresne-boxy": { productId: "UHJvZHVjdDo0MzY=", mediaId: "UHJvZHVjdE1lZGlhOjE1NDg=", position: "30% 50%" },
	// Thule Epos with two bikes, a forest track in low sun (product 299).
	"nosice-bicyklov": {
		productId: "UHJvZHVjdDoyOTk=",
		mediaId: "UHJvZHVjdE1lZGlhOjc3Mw==",
		position: "50% 55%",
	},
	// Nordrive Pro-SLIDE EVO on a car roof under snowy peaks (product 42, media 1776) — the ski
	// shelf's one real mountain scene; Thule SnowPack's roof shot stands on a white sky.
	"nosice-lyzi": {
		productId: "UHJvZHVjdDo0Mg==",
		mediaId: "UHJvZHVjdE1lZGlhOjE3NzY=",
		sourceUrl:
			"https://carfitmanager.com/media/filer_public/filer_public/c5/8b/c58bfb73-a46b-4b08-80f9-36fb15b6e17a/36bfcc7d48747edf6e66fd6dcef474ad6a84b398e3ca38698875f05fbfaef2c0.jpg",
		position: "55% 55%",
	},
	// Carcamp Alba 2 on a Land Rover in the dust (product 465).
	"stresne-stany": {
		productId: "UHJvZHVjdDo0NjU=",
		mediaId: "UHJvZHVjdE1lZGlhOjE2MjM=",
		position: "58% 50%",
	},
};

/** The photo behind the homepage's entry to the advice pages. Thule Epos in a pine forest (product 310). */
export const ADVICE_SCENERY: SceneryPhoto = {
	productId: "UHJvZHVjdDozMTA=",
	mediaId: "UHJvZHVjdE1lZGlhOjg2MA==",
	position: "55% 45%",
};

/**
 * Category banners, by the category's base slug. A sub-category without its own entry uses its
 * parent's; a category with neither gets the designed banner without a photo.
 */
export const BANNER_SCENERY: Readonly<Partial<Record<string, SceneryPhoto>>> = {
	// Thule Motion 3 L on a dark SUV, mist over the mountains (product 302) — the car and the box
	// stand right of centre, the words go over the mist.
	"stresne-boxy": {
		productId: "UHJvZHVjdDozMDI=",
		mediaId: "UHJvZHVjdE1lZGlhOjc5OA==",
		position: "50% 52%",
		mobilePosition: "62% 58%",
	},
	// Menabo Delta bars on the car, without a ski rack (24796, media 120836).
	"stresne-nosice": {
		productId: "UHJvZHVjdDoyNDc5Ng==",
		mediaId: "UHJvZHVjdE1lZGlhOjEyMDgzNg==",
		position: "50% 53%",
	},
	// Close view of a fitted SnowDrive chain (30317, media 148667).
	"snehove-retaze": {
		productId: "UHJvZHVjdDozMDMxNw==",
		mediaId: "UHJvZHVjdE1lZGlhOjE0ODY2Nw==",
		sourceUrl:
			"https://carfitmanager.com/media/filer_public/filer_public/60/4b/604b87f9-8d6a-4043-a93a-87bdb3370190/16280-a-02.webp",
		position: "50% 50%",
	},
	// Epos at the trailhead. Leave room above the cyclist on a short phone banner.
	"nosice-bicyklov": {
		...ADVICE_SCENERY,
		position: "50% 43%",
		mobilePosition: "50% 42%",
	},
	// Thule Epos on a silver car by a lake (product 299).
	"nosice-bicyklov-na-tazne-zariadenie": {
		productId: "UHJvZHVjdDoyOTk=",
		mediaId: "UHJvZHVjdE1lZGlhOjc3NA==",
		position: "50% 62%",
	},
	// Carcamp Alba 2 in the dust (product 465).
	"stresne-stany": {
		productId: "UHJvZHVjdDo0NjU=",
		mediaId: "UHJvZHVjdE1lZGlhOjE2MjM=",
		position: "60% 52%",
	},
	// Give Nordrive’s open ski rack its own shelf.
	"nosice-lyzi": TILE_SCENERY["nosice-lyzi"],
};

/** Every placement with its configured photo. One photo can stand in several. */
export function sceneryPlacements(): { placement: string; photo: SceneryPhoto }[] {
	const bySlug = (prefix: string, config: Readonly<Partial<Record<string, SceneryPhoto>>>) =>
		Object.entries(config).flatMap(([slug, photo]) =>
			photo ? [{ placement: `${prefix}-${slug}`, photo }] : [],
		);
	return [
		...Object.entries(HERO_SCENERY).map(([key, hero]) => ({
			placement: `home-hero-${key}`,
			photo: hero.photo,
		})),
		{ placement: "winter-band", photo: WINTER_BAND_SCENERY },
		{ placement: "advice", photo: ADVICE_SCENERY },
		...bySlug("tile", TILE_SCENERY),
		...bySlug("banner", BANNER_SCENERY),
	];
}

/** Every product whose gallery the scenery reads, for one query. */
export function sceneryProductIds(): string[] {
	return [...new Set(sceneryPlacements().map(({ photo }) => photo.productId))];
}
