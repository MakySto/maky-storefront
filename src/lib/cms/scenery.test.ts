import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./client", () => ({ fetchCmsPage: vi.fn() }));

const { parseBlock } = await import("./blocks");
const { sceneryFromBlocks } = await import("./scenery");
const { mergeScenery } = await import("@/lib/homepage/scenery");

/**
 * The owner's scenery page in Payload, read from its blocks: each photo is placed by its anchor
 * ID. The blocks here have the parsed shape the CMS parser hands over (`blocks.ts`).
 */

const media = (url: string, focal: { focalX: number; focalY: number } = { focalX: 50, focalY: 50 }) => ({
	id: url,
	url,
	alt: "",
	width: 2400,
	height: 1200,
	mimeType: "image/jpeg",
	sizes: {},
	...focal,
});
const common = { id: null, blockName: null, markets: null };
const centre = { position: "50% 50%", mobilePosition: "50% 50%" };

describe("CMS scenery", () => {
	it("places each photo by its anchor ID, the first one winning", () => {
		const scenery = sceneryFromBlocks([
			{
				...common,
				blockType: "image",
				anchorId: "home-hero",
				media: media("https://m/hero.jpg"),
				caption: null,
			},
			{
				...common,
				blockType: "image",
				anchorId: "home-hero",
				media: media("https://m/second.jpg"),
				caption: null,
			},
			{
				...common,
				blockType: "hero",
				anchorId: "banner-stresne-boxy",
				heading: "Strešné boxy",
				subheading: null,
				// The editor marked the box on the roof, top right of the picture.
				media: media("https://m/boxes.jpg", { focalX: 72.5, focalY: 20 }),
				links: [],
			},
			{
				...common,
				blockType: "image",
				anchorId: "tile-stresne-nosice",
				media: media("https://m/racks.jpg"),
				caption: null,
			},
			{
				...common,
				blockType: "image",
				anchorId: "Advice",
				media: media("https://m/advice.jpg"),
				caption: null,
			},
		]);
		expect(scenery).toEqual({
			hero: { url: "https://m/hero.jpg", ...centre },
			advice: { url: "https://m/advice.jpg", ...centre },
			tiles: { "stresne-nosice": { url: "https://m/racks.jpg", ...centre } },
			// The focal point travels with the photo (pages contract v3 §2).
			banners: {
				"stresne-boxy": { url: "https://m/boxes.jpg", position: "72.5% 20%", mobilePosition: "72.5% 20%" },
			},
		});
	});

	describe("a focal point of the placement's own", () => {
		const placed = (focalPoint: unknown) => {
			const raw = {
				id: "018f1000-0000-7000-8000-000000000103",
				alt: "Strešný box na aute",
				url: "https://cms-media.maky.store/media/provider-v3/box.webp",
				mimeType: "image/webp",
				focalX: 40,
				focalY: 30,
			};
			const block = parseBlock({ blockType: "image", anchorId: "home-hero", media: raw, focalPoint }, 0);
			if (!block.ok) throw new Error(block.reason);
			const { position, mobilePosition } = sceneryFromBlocks([block.block]).hero!;
			return [position, mobilePosition];
		};

		it("crops a wide screen and a phone each its own way", () => {
			expect(placed({ desktop: { x: 50, y: 60 }, mobile: { x: 62, y: 58.5 } })).toEqual([
				"50% 60%",
				"62% 58.5%",
			]);
		});

		it("leaves the other screen to the picture's focal point, and a page from before it to it alone", () => {
			expect(placed({ mobile: { x: 62, y: 58 } })).toEqual(["40% 30%", "62% 58%"]);
			expect(placed(undefined)).toEqual(["40% 30%", "40% 30%"]);
		});

		it("is not used when half filled in or out of range, and never costs the picture", () => {
			for (const point of [
				{ x: 10 },
				{ x: 10, y: null },
				{ x: 10, y: 101 },
				{ x: "10", y: 10 },
				"10 10",
				null,
			]) {
				expect(placed({ desktop: point, mobile: point })).toEqual(["40% 30%", "40% 30%"]);
			}
		});
	});

	it("ignores a block without a placement, without a photo, or with a malformed slug", () => {
		const scenery = sceneryFromBlocks([
			{ ...common, blockType: "image", anchorId: null, media: media("https://m/a.jpg"), caption: null },
			{
				...common,
				blockType: "hero",
				anchorId: "home-hero",
				heading: "x",
				subheading: null,
				media: null,
				links: [],
			},
			{
				...common,
				blockType: "image",
				anchorId: "tile-Strešné boxy",
				media: media("https://m/b.jpg"),
				caption: null,
			},
		]);
		expect(scenery).toEqual({ hero: null, advice: null, tiles: {}, banners: {} });
	});

	it("a published photo replaces the Saleor one for its placement only, and never claims a product", () => {
		const saleorImage = (url: string) => ({
			url,
			position: "40% 60%",
			mobilePosition: "40% 60%",
			source: "saleor" as const,
		});
		const merged = mergeScenery(
			{
				hero: null,
				heroes: { roofBox: saleorImage("https://cdn/hero.jpg") },
				advice: saleorImage("https://cdn/advice.jpg"),
				winterBand: saleorImage("https://cdn/chain.jpg"),
				tiles: { "stresne-boxy": saleorImage("https://cdn/boxes.jpg") },
				banners: {},
			},
			{
				hero: { url: "https://m/hero.jpg", position: "30% 65%", mobilePosition: "62% 58%" },
				advice: null,
				tiles: { "stresne-nosice": { url: "https://m/racks.jpg", ...centre } },
				banners: {},
			},
		);
		// The editor's focal points — never a hard-coded centre.
		expect(merged?.hero).toEqual({
			url: "https://m/hero.jpg",
			position: "30% 65%",
			mobilePosition: "62% 58%",
			source: "cms",
		});
		expect(merged?.heroes.roofBox?.source).toBe("saleor");
		expect(merged?.winterBand?.url).toBe("https://cdn/chain.jpg");
		expect(merged?.advice?.source).toBe("saleor");
		expect(Object.keys(merged?.tiles ?? {}).sort()).toEqual(["stresne-boxy", "stresne-nosice"]);
		expect(mergeScenery(null, null)).toBeNull();
	});
});
