import { getImageProps } from "next/image";
import { describe, expect, it } from "vitest";

import { galleryPhotoLoader } from "./gallery-photo-loader";

const RENDITION = "https://cdn.maky.store/thumbnails/products/carrier_thumbnail_1024.webp";
const STORED = "https://cdn.maky.store/products/carrier.jpg";

const candidates = (loader?: ReturnType<typeof galleryPhotoLoader>) => {
	const { props } = getImageProps({ src: RENDITION, alt: "", fill: true, sizes: "90vw", loader });
	return props.srcSet!.split(", ").map((entry) => {
		const [url, width] = entry.split(" ");
		return { url, width: Number.parseInt(width), source: new URL(url, "https://x").searchParams.get("url") };
	});
};

describe("the gallery's candidates", () => {
	it("take the stored file for the widest one only", () => {
		for (const { width, source } of candidates(galleryPhotoLoader(STORED))) {
			expect(source).toBe(width > 1200 ? STORED : RENDITION);
		}
		expect(candidates(galleryPhotoLoader(STORED)).some(({ source }) => source === STORED)).toBe(true);
	});

	it("are otherwise the addresses next/image writes itself, so a picture is not made twice", () => {
		expect(candidates(galleryPhotoLoader(RENDITION))).toEqual(candidates());
	});
});
