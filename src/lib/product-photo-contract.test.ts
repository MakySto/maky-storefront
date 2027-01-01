import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { withGalleryPhotos } from "@/lib/gallery-photos";
import { type FeedProduct, feedItemsFor } from "@/lib/merchant-feed/item";
import { productJsonLdOptions } from "@/lib/seo/product-jsonld-options";
import { type GalleryMedia, getGalleryImages } from "@/ui/components/pdp/gallery-images";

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
const SHA256 = "4a2d242d3c2541874f477ae59a2a98c8e82ec3d4305a0612d117e0753a47a88e";

const example = JSON.parse(BYTES.toString("utf8")) as {
	contract: string;
	usage: { aliases: string[] };
	productMedia: { alt: string; metadata: Record<string, string> };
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

const { alt, metadata } = example.productMedia;
const delivered = media("example", 0, alt, metadata);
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

/** The pictures Google gets for a product, the main one first; the page's structured data has to name the same. */
const google = (...gallery: GalleryMedia[]) => {
	const p = product(...gallery);
	const { items, skipped } = feedItemsFor(p, "sk-eur");
	expect(skipped).toBeNull();
	const urls = [items[0]!.imageLink, ...items[0]!.additionalImageLinks];
	expect(productJsonLdOptions(p, "sk-eur", getGalleryImages(p, null)).images).toEqual(urls);
	return urls;
};

describe("CFM's product photo contract (maky.product-photo/1)", () => {
	it("is tested on the bytes CFM tests", () => {
		expect(createHash("sha256").update(BYTES).digest("hex")).toBe(SHA256);
		expect(example.contract).toBe("maky.product-photo/1");
	});

	it("the gallery shows the photograph as what CFM says it is: the main one, and an illustration", () => {
		expect(getGalleryImages(product(delivered), null)).toEqual([
			{
				id: "example",
				url: delivered.photo,
				originalUrl: delivered.url,
				alt: "Nosič bicyklov na ťažné zariadenie",
				illustrative: true,
				sourceUrl: metadata.cfm_source_url,
				role: "main",
			},
		]);
	});

	it("the description finds it by its own address and by every other one CFM lists", () => {
		expect(example.usage.aliases).toHaveLength(1);
		for (const address of [metadata.cfm_source_url!, ...example.usage.aliases]) {
			const text = JSON.stringify({
				blocks: [{ type: "image", data: { file: { url: address }, caption: "" } }],
			});
			const { blocks } = JSON.parse(withGalleryPhotos(text, [delivered]) as string) as {
				blocks: { data: unknown }[];
			};
			expect(blocks[0]!.data).toEqual({ file: { url: delivered.photo }, caption: "", alt });
		}
	});

	it("stays the main picture of a product that has no other, which stays in the feed", () => {
		expect(google(delivered)).toEqual([delivered.url]);
	});

	it("gives way to a photograph of the product itself, `main` or not", () => {
		const truthful: Record<string, string>[] = [
			{},
			{ cfm_photo_role: "gallery" },
			{ cfm_photo_role: "scene", cfm_illustrative: "false" },
		];
		for (const rows of truthful) {
			const own = media("own", 1, "Nosič bicyklov na aute", rows);
			expect(google(delivered, own)).toEqual([own, delivered].map(stored));
		}
		const card = media("card", 0, alt, {
			...metadata,
			cfm_source_url: "https://cfm/card.jpg",
			cfm_photo_role: "card",
		});
		const own = media("own", 2, "Nosič bicyklov na aute", {});
		expect(google(card, { ...delivered, sortOrder: 1 }, own)).toEqual([own, card, delivered].map(stored));
	});

	it("never gives way to a drawing", () => {
		const drawing = media("drawing", 0, "Rozmery nosiča", { cfm_photo_role: "drawing" });
		expect(google(drawing, { ...delivered, sortOrder: 1 })).toEqual([delivered, drawing].map(stored));
	});
});
