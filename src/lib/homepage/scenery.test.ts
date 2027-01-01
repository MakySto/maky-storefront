import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/graphql", () => ({ executePublicGraphQL: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/cms/client", () => ({ fetchCmsPage: vi.fn() }));

const { resolveScenery, heroImage, heroWithPhoto, mergeScenery, missingPhotos, sceneryUrls } = await import(
	"./scenery"
);
const {
	HERO_SCENERY,
	TILE_SCENERY,
	BANNER_SCENERY,
	ADVICE_SCENERY,
	WINTER_BAND_SCENERY,
	sceneryPlacements,
	sceneryProductIds,
} = await import("@/config/storefront-imagery");

/**
 * The scenery configuration resolved against the stored files Saleor answered with. Pure: the
 * GraphQL call is not made here, only the mapping from (product, media) to a photo.
 */
const key = (photo: { productId: string; mediaId: string }) => `${photo.productId}/${photo.mediaId}`;

describe("scenery", () => {
	it("resolves every configured photo that Saleor still has, with its crop", () => {
		const urls = new Map<string, string>([
			[key(HERO_SCENERY.roofBox.photo), "https://cdn.example/hero.jpg"],
			[key(HERO_SCENERY.winter.photo), "https://cdn.example/winter.jpg"],
			[key(WINTER_BAND_SCENERY), "https://cdn.example/chain.jpg"],
			[key(ADVICE_SCENERY), "https://cdn.example/advice.jpg"],
			[key(TILE_SCENERY["stresne-boxy"]!), "https://cdn.example/boxes.jpg"],
			[key(BANNER_SCENERY["nosice-bicyklov-na-tazne-zariadenie"]!), "https://cdn.example/bikes.jpg"],
		]);
		const scenery = resolveScenery(urls);

		// The configured heroes wait for the market's choice; only Payload fills `hero` itself.
		expect(scenery.hero).toBeNull();
		expect(scenery.heroes.roofBox).toEqual({
			url: "https://cdn.example/hero.jpg",
			position: HERO_SCENERY.roofBox.photo.position,
			mobilePosition: HERO_SCENERY.roofBox.photo.mobilePosition,
			source: "saleor",
		});
		expect(scenery.heroes.winter?.url).toBe("https://cdn.example/winter.jpg");
		expect(scenery.winterBand?.url).toBe("https://cdn.example/chain.jpg");
		expect(scenery.advice?.url).toBe("https://cdn.example/advice.jpg");
		expect(scenery.tiles["stresne-boxy"]?.url).toBe("https://cdn.example/boxes.jpg");
		// A photo without a phone crop uses its desktop one.
		expect(scenery.tiles["stresne-boxy"]?.mobilePosition).toBe(TILE_SCENERY["stresne-boxy"]!.position);
		expect(scenery.banners["nosice-bicyklov-na-tazne-zariadenie"]?.url).toBe("https://cdn.example/bikes.jpg");
		// Two placements of the same photograph, each with its own focal point.
		expect(scenery.banners["nosice-bicyklov"]?.url).toBe(scenery.advice?.url);
		expect(scenery.banners["nosice-bicyklov"]?.mobilePosition).toBe(
			BANNER_SCENERY["nosice-bicyklov"]!.mobilePosition,
		);
	});

	it("leaves a placement out when its photo is gone from the gallery — never another photo", () => {
		const scenery = resolveScenery(new Map());
		expect(scenery.hero).toBeNull();
		expect(scenery.heroes).toEqual({});
		expect(scenery.winterBand).toBeNull();
		expect(scenery.advice).toBeNull();
		expect(scenery.tiles).toEqual({});
		expect(scenery.banners).toEqual({});
	});

	it("asks Saleor for each product once", () => {
		const ids = sceneryProductIds();
		expect(new Set(ids).size).toBe(ids.length);
		for (const hero of Object.values(HERO_SCENERY)) expect(ids).toContain(hero.photo.productId);
		expect(ids).toContain(WINTER_BAND_SCENERY.productId);
	});

	it("takes the market's chosen hero, and the owner's Payload hero over any of them", () => {
		const urls = new Map<string, string>([[key(HERO_SCENERY.roofBox.photo), "https://cdn.example/box.jpg"]]);
		const saleor = resolveScenery(urls);
		expect(heroImage(saleor, "roofBox")?.url).toBe("https://cdn.example/box.jpg");
		// A photo is only ever given under its own key; the page asks for another key (below).
		expect(heroImage(saleor, "winter")).toBeNull();
		expect(heroImage(saleor, null)).toBeNull();
		expect(heroImage(null, "roofBox")).toBeNull();

		const owners = mergeScenery(saleor, {
			hero: { url: "https://m/owner.jpg", position: "30% 65%", mobilePosition: "60% 65%" },
			advice: null,
			tiles: {},
			banners: {},
		});
		expect(heroImage(owners, "winter")).toEqual({
			url: "https://m/owner.jpg",
			position: "30% 65%",
			mobilePosition: "60% 65%",
			source: "cms",
		});
		expect(heroImage(owners, null)?.source).toBe("cms");
		// The configured heroes and the winter band survive the merge.
		expect(owners?.heroes.roofBox?.url).toBe("https://cdn.example/box.jpg");
	});

	it("takes the other configured hero, scene and product together, while the chosen photo is gone", () => {
		const onlyBox = resolveScenery(
			new Map([[key(HERO_SCENERY.roofBox.photo), "https://cdn.example/box.jpg"]]),
		);
		expect(heroWithPhoto(onlyBox, "winter")).toBe("roofBox");
		expect(heroWithPhoto(onlyBox, "roofBox")).toBe("roofBox");
		// Nothing to choose from: the choice stands, and the hero keeps its own ground.
		expect(heroWithPhoto(resolveScenery(new Map()), "winter")).toBe("winter");
		expect(heroWithPhoto(null, "winter")).toBe("winter");
	});

	it("names every placement whose configured photo is gone, with the ids to look for", () => {
		const shared = key(HERO_SCENERY.roofBox.photo);
		const urls = new Map(sceneryPlacements().map(({ photo }) => [key(photo), "https://cdn.example/x.jpg"]));
		expect(missingPhotos(urls)).toEqual([]);
		urls.delete(shared);
		expect(missingPhotos(urls)).toEqual([
			"home-hero-roofBox Product:302/ProductMedia:798",
			"banner-stresne-boxy Product:302/ProductMedia:798",
		]);
	});

	describe("a configured photo CFM has put in again as a better file", () => {
		const { photo } = HERO_SCENERY.winter;
		const NEW_ID = "UHJvZHVjdE1lZGlhOjk5OTk5OQ=="; // ProductMedia:999999
		const row = (id: string, url: string, rows: Record<string, string> = {}) => ({
			id,
			url,
			metadata: Object.entries(rows).map(([key, value]) => ({ key, value })),
		});
		const from = (...media: ReturnType<typeof row>[]) => sceneryUrls([{ id: photo.productId, media }]);

		it("is found under its new id by its address, and the log says which id to write down", () => {
			const { urls, moved } = from(
				row("UHJvZHVjdE1lZGlhOjE=", "https://cdn.example/other.jpg", {
					cfm_source_url: "https://cfm/other.jpg",
				}),
				row(NEW_ID, "https://cdn.example/better.jpg", { cfm_source_url: photo.sourceUrl! }),
			);
			expect(resolveScenery(urls).heroes.winter).toEqual({
				url: "https://cdn.example/better.jpg",
				position: photo.position,
				mobilePosition: photo.mobilePosition,
				source: "saleor",
			});
			expect(moved).toEqual(["home-hero-winter Product:30317/ProductMedia:148666 -> ProductMedia:999999"]);
			expect(missingPhotos(urls)).not.toContainEqual(expect.stringContaining("ProductMedia:148666"));
		});

		it("is found when the file moved too, and its address is one of the previous ones", () => {
			const { urls } = from(
				row(NEW_ID, "https://cdn.example/better.jpg", {
					cfm_source_url: "https://cfm/new.jpg",
					cfm_previous_source_urls: JSON.stringify(["https://cfm/older.jpg", photo.sourceUrl]),
				}),
			);
			expect(urls.get(key(photo))).toBe("https://cdn.example/better.jpg");
		});

		it("keeps the configured row while Saleor still has it, and never takes another product's", () => {
			const better = row(NEW_ID, "https://cdn.example/better.jpg", { cfm_source_url: photo.sourceUrl! });
			const both = from(row(photo.mediaId, "https://cdn.example/today.webp"), better);
			expect(both.urls.get(key(photo))).toBe("https://cdn.example/today.webp");
			expect(both.moved).toEqual([]);
			const elsewhere = sceneryUrls([{ id: HERO_SCENERY.roofBox.photo.productId, media: [better] }]);
			expect(elsewhere.urls.has(key(photo))).toBe(false);
		});
	});

	describe("a configured photo CFM has hidden", () => {
		const HIDDEN = { cfm_hidden_at: "2027-01-15T09:30:00Z" };
		const row = (id: string, name: string, rows: Record<string, string> = {}) => ({
			id,
			url: `https://cdn.example/${name}.jpg`,
			metadata: Object.entries(rows).map(([key, value]) => ({ key, value })),
		});
		const NEW_ID = btoa("ProductMedia:999999");
		const placements = sceneryPlacements().map(({ placement, photo }) => [placement, photo] as const);

		it.each(placements)(
			"%s takes the photo that replaced it, by the address the hidden one carries",
			(_, photo) => {
				const source = photo.sourceUrl ?? "https://cfm/old.jpg";
				const successors: Record<string, string>[] = [
					{ cfm_source_url: source },
					{ cfm_source_url: "https://cfm/new.jpg", cfm_previous_source_urls: JSON.stringify([source]) },
				];
				for (const successor of successors) {
					const { urls } = sceneryUrls([
						{
							id: photo.productId,
							media: [
								row(NEW_ID, "new", successor),
								row(photo.mediaId, "old", { cfm_source_url: source, ...HIDDEN }),
							],
						},
					]);
					expect(urls.get(key(photo))).toBe("https://cdn.example/new.jpg");
				}
			},
		);

		it.each(placements)("%s keeps its photo until the replacement may be seen", (_, photo) => {
			const source = photo.sourceUrl ?? "https://cfm/old.jpg";
			const { urls, moved } = sceneryUrls([
				{
					id: photo.productId,
					media: [
						row(NEW_ID, "new", { cfm_source_url: source, ...HIDDEN }),
						row(photo.mediaId, "old", { cfm_source_url: source }),
					],
				},
			]);
			expect(urls.get(key(photo))).toBe("https://cdn.example/old.jpg");
			expect(moved).toEqual([]);
		});

		it("is never shown, and the log names the placement, when nothing says what replaced it", () => {
			const { photo } = HERO_SCENERY.roofBox;
			const { urls } = sceneryUrls([
				{
					id: photo.productId,
					media: [
						row(photo.mediaId, "old", HIDDEN),
						row(NEW_ID, "other", { cfm_source_url: "https://cfm/x.jpg" }),
					],
				},
			]);
			expect(urls.has(key(photo))).toBe(false);
			expect(missingPhotos(urls)).toContain("home-hero-roofBox Product:302/ProductMedia:798");
		});
	});

	// CFM neither deletes nor replaces these (`chranene_media_webu.json` in CarFitManager-4, its contract
	// `PRODUCT_PHOTO_V1` §7). When this list changes, send CFM the new one before the new photo goes live.
	it("uses exactly the photos CFM protects", () => {
		const used = sceneryPlacements().map(({ photo }) =>
			`${atob(photo.productId)}/${atob(photo.mediaId)}`.replaceAll(/Product(Media)?:/g, ""),
		);
		expect([...new Set(used)].sort()).toEqual([
			"24796/120836",
			"299/773",
			"299/774",
			"302/798",
			"30317/148666",
			"30317/148667",
			"30317/148672",
			"310/860",
			"42/1776",
			"436/1548",
			"465/1623",
		]);
	});
});
