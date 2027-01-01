import { describe, expect, it } from "vitest";

import { getGalleryImages, type GalleryMedia, publishedImageUrls } from "./gallery-images";

const image = (id: number, sortOrder: number | null = id): GalleryMedia => ({
	id: `TWVkaWE6${id}`,
	url: `https://cdn.example/${id}.jpg`,
	alt: `Obrázok ${id}`,
	type: "IMAGE",
	sortOrder,
});

describe("getGalleryImages", () => {
	it("returns the full product gallery for a single-variant product", () => {
		// The CFM catalog shape: one sale-to-order variant, with only the primary
		// image assigned to it. The gallery must still be all 11 images.
		const media = Array.from({ length: 11 }, (_, index) => image(index));
		const variant = { media: [media[0]] };

		const gallery = getGalleryImages({ media, variants: [variant] }, variant);

		expect(gallery).toHaveLength(11);
		expect(gallery[0].url).toBe(media[0].url);
	});

	it("preserves Saleor's media order and takes ALT from Saleor", () => {
		const media = [image(1), image(2), image(3)];

		const gallery = getGalleryImages({ media, variants: [{}] }, null);

		expect(gallery.map((row) => row.url)).toEqual(media.map((row) => row.url));
		expect(gallery.map((row) => row.alt)).toEqual(["Obrázok 1", "Obrázok 2", "Obrázok 3"]);
	});

	it("keeps every preview paired with its original and ALT after sorting, including Discovery positions 6 and 9", () => {
		const media = Array.from({ length: 9 }, (_, i) => ({
			...image(i + 1),
			photo: `https://cdn.example/1024/${i + 1}.webp`,
		}));
		const expected = media.map(({ id, photo, url, alt }) => ({ id, url: photo, originalUrl: url, alt }));

		expect(getGalleryImages({ media: media.toReversed() }, null)).toEqual(expected);
		const variant = { media: [media[8], media[5]] };
		expect(getGalleryImages({ media, variants: [variant, {}] }, variant)).toEqual([expected[5], expected[8]]);
	});

	it("sorts by Saleor sortOrder and keeps equal or missing positions stable", () => {
		const media = [image(5, null), image(3, 1), image(4, 1), image(2, 0), image(6, null)];

		const gallery = getGalleryImages({ media, variants: [{}] }, null);

		expect(gallery.map((row) => row.url)).toEqual([
			image(2).url,
			image(3).url,
			image(4).url,
			image(5).url,
			image(6).url,
		]);
	});

	it("never duplicates a thumbnail alongside the gallery", () => {
		const media = [image(1), image(2)];

		const gallery = getGalleryImages(
			{ media, thumbnail: { url: media[0].url, alt: "thumb" }, variants: [{}] },
			null,
		);

		expect(gallery).toHaveLength(2);
		expect(new Set(gallery.map((row) => row.url)).size).toBe(2);
	});

	it("stays usable with a single image", () => {
		const gallery = getGalleryImages({ media: [image(1)], variants: [{}] }, null);
		expect(gallery).toHaveLength(1);
	});

	it("still lets a multi-variant product show its own variant images", () => {
		const media = [image(1), image(2), image(3)];
		const variant = { media: [media[2]] };

		const gallery = getGalleryImages({ media, variants: [variant, {}] }, variant);

		expect(gallery).toEqual([{ id: media[2].id, url: media[2].url, alt: media[2].alt }]);
	});

	it("drops non-image media", () => {
		const media = [image(1), { url: "https://youtu.be/x", alt: null, type: "VIDEO" }];

		expect(getGalleryImages({ media, variants: [{}] }, null)).toHaveLength(1);
	});

	it("falls back to the thumbnail when there is no media at all", () => {
		const gallery = getGalleryImages(
			{ media: [], thumbnail: { url: "https://cdn.example/t.jpg", alt: "t" }, variants: [{}] },
			null,
		);

		expect(gallery).toEqual([{ url: "https://cdn.example/t.jpg", alt: "t" }]);
	});

	it("returns nothing when the product has no imagery", () => {
		expect(getGalleryImages({ media: [], variants: [{}] }, null)).toEqual([]);
	});
});

describe("stable media identity", () => {
	it("carries Saleor's media id through to the gallery", () => {
		// The carousel keys on this instead of url+index, and it is the key the
		// localized-ALT contract with CFM is specified against. Saleor's `url` is
		// a size-parameterised rendition, not an identity.
		const media = [image(1), image(2), image(3)];

		const gallery = getGalleryImages({ media, variants: [{}] }, null);

		expect(gallery.map((row) => row.id)).toEqual(["TWVkaWE61", "TWVkaWE62", "TWVkaWE63"]);
	});

	it("leaves the thumbnail fallback without a media id", () => {
		// The thumbnail is a rendition, not a media row — inventing an id for it
		// would put a key in the contract that CFM can never match.
		const gallery = getGalleryImages(
			{ media: [], thumbnail: { url: "https://cdn.example/t.jpg", alt: "t" }, variants: [{}] },
			null,
		);

		expect(gallery[0].id).toBeUndefined();
	});
});

describe('getGalleryImages never publishes the grey "no image" GIF', () => {
	const PLACEHOLDER =
		"https://cdn.maky.store/thumbnails/products/c32bc543a46f5bf4eff3becb79dffc196d598106ae2608c85b48516_14c60dff_thumbnail_4.gif";
	const placeholder = (id: number): GalleryMedia => ({ ...image(id), url: PLACEHOLDER });

	it("drops it from a gallery that also has real photos", () => {
		const gallery = getGalleryImages({ media: [placeholder(1), image(2), image(3)], variants: [{}] }, null);
		expect(gallery.map((row) => row.url)).toEqual([image(2).url, image(3).url]);
	});

	it("checks the stored file when the preview URL has no content hash yet", () => {
		const media = [
			{ ...placeholder(1), photo: "https://api.maky.store/thumbnail/media-id/1024/WEBP/" },
			{ ...image(2), photo: PLACEHOLDER },
		];
		expect(getGalleryImages({ media }, null)).toEqual([]);
	});

	it("falls through to a real thumbnail when the placeholder was the only media", () => {
		const thumbnail = { url: "https://cdn.example/thumb.jpg", alt: "thumb" };
		const gallery = getGalleryImages({ media: [placeholder(1)], thumbnail, variants: [{}] }, null);
		expect(gallery).toEqual([{ url: thumbnail.url, alt: "thumb" }]);
	});

	it("returns nothing — the localized empty state — when the placeholder is all there is", () => {
		// 80 Slovak products are exactly this: the GIF as media AND as thumbnail.
		const gallery = getGalleryImages(
			{ media: [placeholder(1)], thumbnail: { url: PLACEHOLDER, alt: null }, variants: [{}] },
			null,
		);
		expect(gallery).toEqual([]);
	});

	it("drops it from a variant's own gallery too", () => {
		const variant = { media: [placeholder(7), image(8)] };
		const gallery = getGalleryImages({ media: [image(1)], variants: [variant, {}] }, variant);
		expect(gallery.map((row) => row.url)).toEqual([image(8).url]);
	});

	it("marks a picture CFM says is an illustration, and no other", () => {
		const marked: GalleryMedia = { ...image(1), metadata: [{ key: "cfm_illustrative", value: "true" }] };
		const other: GalleryMedia = { ...image(2), metadata: [{ key: "cfm_illustrative", value: "false" }] };
		const gallery = getGalleryImages({ media: [marked, other, image(3)], variants: [{}] }, null);
		expect(gallery.map((row) => row.illustrative)).toEqual([true, undefined, undefined]);
	});

	describe("as Google and a shared link get it", () => {
		const marked = (id: number, rows: Record<string, string>): GalleryMedia => ({
			...image(id),
			metadata: Object.entries(rows).map(([key, value]) => ({ key, value })),
		});
		const published = (media: GalleryMedia[]) =>
			publishedImageUrls(getGalleryImages({ media, variants: [{}] }, null));

		it("puts a picture of the product before an illustrative one, and keeps the rest in order", () => {
			const media = [
				marked(1, { cfm_illustrative: "true" }),
				marked(2, { cfm_illustrative: "true" }),
				image(3),
				image(4),
			];
			expect(published(media)).toEqual([3, 1, 2, 4].map((id) => image(id).url));
			// The gallery on the page is not reordered: there the picture is labelled.
			expect(getGalleryImages({ media, variants: [{}] }, null).map((row) => row.url)).toEqual(
				[1, 2, 3, 4].map((id) => image(id).url),
			);
		});

		it("takes the truest picture first, then the best role, then the gallery order", () => {
			const exact = (role: string) => ({ cfm_photo_role: role });
			const other = (role: string) => ({ ...exact(role), cfm_illustrative: "true" });
			// From the best to the last resort. Every picture is put before all the better ones and still loses.
			const order = [
				exact("card"),
				exact("main"),
				exact("gallery"),
				exact("scene"),
				other("card"),
				other("main"),
				other("gallery"),
				other("scene"),
				exact("drawing"),
			].map((rows, index) => marked(index + 1, rows));
			for (let best = 0; best < order.length; best++) {
				const media = order
					.slice(best)
					.map((item, index, all) => ({ ...item, sortOrder: all.length - index }));
				expect(published(media)[0], JSON.stringify(order[best]!.metadata)).toBe(order[best]!.url);
				expect(published(media)).toHaveLength(media.length);
			}
		});

		it("counts a picture without a role, or with a word it does not know, by its place in the gallery", () => {
			for (const rows of [{}, { cfm_photo_role: "" }, { cfm_photo_role: "poster" }] as Record<
				string,
				string
			>[]) {
				const media = [marked(1, rows), marked(2, { cfm_photo_role: "gallery" }), marked(3, {})];
				expect(published(media)).toEqual([1, 2, 3].map((id) => image(id).url));
				const [first] = getGalleryImages({ media, variants: [{}] }, null);
				expect(first).not.toHaveProperty("role");
			}
			// `"false"` and an empty value say the same as no mark at all.
			for (const value of ["false", "", "FALSE"]) {
				expect(published([marked(1, { cfm_illustrative: value }), image(2)])[0]).toBe(image(1).url);
			}
		});

		it("keeps the illustrative pictures of a product that has no other", () => {
			const media = [marked(1, { cfm_illustrative: "true" }), marked(2, { cfm_illustrative: "true" })];
			expect(published(media)).toEqual([image(1).url, image(2).url]);
		});

		it("names a photograph once, by its address or by where CFM took it from", () => {
			const source = "https://example.invalid/foto.jpg";
			const media = [
				marked(1, { cfm_source_url: source }),
				image(1),
				marked(2, { cfm_source_url: source }),
				marked(3, { cfm_source_url: "https://example.invalid/ina.jpg" }),
				marked(4, { cfm_source_url: " " }),
				marked(5, { cfm_source_url: "" }),
			];
			expect(published(media)).toEqual([1, 3, 4, 5].map((id) => image(id).url));
		});
	});
});
