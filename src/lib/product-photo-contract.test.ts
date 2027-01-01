import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { withGalleryPhotos } from "@/lib/gallery-photos";
import { type FeedProduct, feedItemsFor } from "@/lib/merchant-feed/item";
import { productJsonLdOptions } from "@/lib/seo/product-jsonld-options";
import { type GalleryMedia, getGalleryImages, publishedImageUrls } from "@/ui/components/pdp/gallery-images";

/**
 * A product photograph from CFM through Saleor to the page and the Google feed, on CFM's own example.
 *
 * `__fixtures__/product-photo/maky-product-photo-1.example.json` is byte for byte the file CFM keeps beside
 * its contract `PRODUCT_PHOTO_V1` (`backend/docs/contracts/examples/`); CFM's gallery test reads the same one.
 * Only what CFM sends to Saleor (`productMedia`) is used here. Saleor's half, the row's id and the two
 * addresses it serves the file from, is made up.
 */
const BYTES = readFileSync(
	join(__dirname, "__fixtures__", "product-photo", "maky-product-photo-1.example.json"),
);
const SHA256 = "00706fba41da192576b542b0bc88cf2b829bfca479f9798272d016f2d33a1c5d";

type ProductMedia = { alt: string; metadata: Record<string, string> };
const example = JSON.parse(BYTES.toString("utf8")) as {
	contract: string;
	usage: { previous_urls: string[] };
	productMedia: ProductMedia;
	illustrative: { productMedia: ProductMedia };
};

const media = (id: string, sortOrder: number, alt: string, rows: Record<string, string>) => ({
	id,
	sortOrder,
	alt,
	type: "IMAGE",
	url: `https://cdn.maky.store/products/${id}.jpg`,
	photo: `https://cdn.maky.store/thumbnails/products/${id}_thumbnail_1024.webp`,
	metadata: Object.entries(rows).map(([key, value]) => ({ key, value })),
});

const sent = (id: string, sortOrder: number, { alt, metadata }: ProductMedia, rows = {}) =>
	media(id, sortOrder, alt, { ...metadata, ...rows });
const { metadata } = example.productMedia;
const main = sent("main", 0, example.productMedia);
const illustrative = sent("illustrative", 1, example.illustrative.productMedia);
const stored = ({ url }: GalleryMedia) => url;

const price = { gross: { amount: 399, currency: "EUR" } };
const product = (...gallery: GalleryMedia[]): FeedProduct => ({
	id: "UHJvZHVjdDox",
	name: "Nosič bicyklov",
	slug: "nosic-bicyklov",
	isAvailableForPurchase: true,
	category: { id: "Q2F0ZWdvcnk6MQ==", slug: "nosice-bicyklov", name: "Nosiče bicyklov" },
	attributes: [
		{ attribute: { externalReference: "cfm:attribute:manufacturer" }, values: [{ name: "Green Valley" }] },
	],
	media: gallery,
	variants: [{ id: "UHJvZHVjdFZhcmlhbnQ6MQ==", name: "1", pricing: { price, priceUndiscounted: price } }],
	pricing: { priceRange: { start: price, stop: price } },
});

/**
 * The pictures Google gets for a product, the main one first. The page's structured data names the same ones, and
 * a shared link (`page.tsx`) shows the first.
 */
const google = (...gallery: GalleryMedia[]) => {
	const p = product(...gallery);
	const { items, skipped } = feedItemsFor(p, "sk-eur");
	expect(skipped).toBeNull();
	const urls = [items[0]!.imageLink, ...items[0]!.additionalImageLinks];
	const shown = getGalleryImages(p, null);
	expect(productJsonLdOptions(p, "sk-eur", shown).images).toEqual(urls);
	expect(publishedImageUrls(shown)).toEqual(urls);
	return urls;
};

/** What a description's photograph becomes once the gallery is known. */
const inDescription = (address: string, ...gallery: GalleryMedia[]) => {
	const text = JSON.stringify({
		blocks: [{ type: "image", data: { file: { url: address }, caption: "" } }],
	});
	return (JSON.parse(withGalleryPhotos(text, gallery) as string) as { blocks: { data: unknown }[] })
		.blocks[0]!.data;
};

describe("CFM's product photo contract (maky.product-photo/1)", () => {
	it("is tested on the bytes CFM tests", () => {
		expect(createHash("sha256").update(BYTES).digest("hex")).toBe(SHA256);
		expect(example.contract).toBe("maky.product-photo/1");
	});

	it("the gallery keeps Saleor's order and says which photograph only illustrates", () => {
		expect(getGalleryImages(product(main, illustrative), null)).toEqual([
			{
				id: "main",
				url: main.photo,
				originalUrl: main.url,
				alt: "Nosič bicyklov na ťažné zariadenie",
				sourceUrl: metadata.cfm_source_url,
				role: "main",
			},
			{
				id: "illustrative",
				url: illustrative.photo,
				originalUrl: illustrative.url,
				alt: "Nosič bicyklov na ťažné zariadenie na aute (ilustračná fotka)",
				illustrative: true,
				sourceUrl: example.illustrative.productMedia.metadata.cfm_source_url,
				role: "scene",
			},
		]);
	});

	describe("the addresses (§3)", () => {
		const today = metadata.cfm_source_url!;
		const [before] = example.usage.previous_urls;
		const own = { file: { url: main.photo }, caption: "", alt: main.alt };

		it("the description finds a photograph by today's address and by a previous one", () => {
			expect(inDescription(today, main, illustrative)).toEqual(own);
			expect(inDescription(before!, main, illustrative)).toEqual(own);
			expect(inDescription("https://carfitmanager.com/media/other.jpg", main)).toEqual({
				file: { url: "https://carfitmanager.com/media/other.jpg" },
				caption: "",
			});
		});

		it("still finds it when the gallery holds another file: the address changes, the list grows", () => {
			const moved = sent("main", 0, example.productMedia, {
				cfm_source_url: "https://carfitmanager.com/media/filer_public/new.jpg",
				cfm_previous_source_urls: JSON.stringify([before, today]),
			});
			for (const address of [before!, today]) expect(inDescription(address, moved)).toEqual(own);
		});

		it("an address that is another photograph's today is that one's, whichever comes first", () => {
			const other = media("other", 1, "Iná fotka", { cfm_source_url: before! });
			expect(inDescription(before!, main, other)).toMatchObject({ file: { url: other.photo } });
		});
	});

	describe("the main picture for Google, the structured data and a shared link (§4)", () => {
		it("is the product's own, wherever the illustration stands in the gallery", () => {
			expect(google(main, illustrative)).toEqual([main, illustrative].map(stored));
			expect(google({ ...main, sortOrder: 5 }, illustrative)).toEqual([main, illustrative].map(stored));
		});

		it("is the product's own before an illustration that says it is `card` or `main`", () => {
			const own: Record<string, string>[] = [
				{},
				{ cfm_photo_role: "gallery" },
				{ cfm_photo_role: "scene", cfm_illustrative: "false" },
			];
			for (const role of ["card", "main"]) {
				const posing = sent("illustrative", 0, example.illustrative.productMedia, { cfm_photo_role: role });
				for (const rows of own) {
					const plain = media("own", 1, "Nosič bicyklov", rows);
					expect(google(posing, plain)).toEqual([plain, posing].map(stored));
				}
			}
		});

		it("is what there is, when nothing suits: the product does not leave the feed", () => {
			const drawing = media("drawing", 0, "Rozmery nosiča", { cfm_photo_role: "drawing" });
			const scene = media("scene", 0, "Nosič na aute", { cfm_photo_role: "scene" });
			for (const only of [illustrative, drawing, scene]) expect(google(only)).toEqual([only.url]);
			expect(google(drawing, illustrative)).toEqual([illustrative, drawing].map(stored));
		});

		it("is none without a picture: not in the feed, and no image in the structured data", () => {
			const bare = product();
			expect(feedItemsFor(bare, "sk-eur").skipped).toBe("no-image");
			expect(getGalleryImages(bare, null)).toEqual([]);
			expect(productJsonLdOptions(bare, "sk-eur", []).images).toBeUndefined();
		});
	});
});
