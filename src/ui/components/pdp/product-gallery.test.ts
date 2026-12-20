import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { ProductGallery } from "./product-gallery";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

it("renders and preloads previews without requesting originals before zoom", () => {
	const images = [1, 2].map((id) => ({
		url: `/preview-${id}.webp`,
		originalUrl: `/original-${id}.jpg`,
		alt: `Fotografia ${id}`,
	}));
	const html = renderToStaticMarkup(createElement(ProductGallery, { images, productName: "Discovery" }));

	expect(html).toContain("preview-1.webp");
	expect(html).toContain("preview-2.webp");
	expect(html).not.toContain("original-");
});

it("makes one photograph and one corresponding thumbnail tabbable in a long gallery", () => {
	const images = Array.from({ length: 18 }, (_, i) => ({ url: "/photo-" + i + ".webp", alt: "Epos " + i }));
	const html = renderToStaticMarkup(createElement(ProductGallery, { images, productName: "Epos" }));
	expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(18);
	expect(html.match(/aria-current="true"/g)).toHaveLength(1);
	expect(html.match(/tabindex="0"/gi)).toHaveLength(2);
	expect(html.match(/tabindex="-1"/gi)).toHaveLength(34);
});

it("keeps zoom but skips the rail and arrows for a single photo", () => {
	const html = renderToStaticMarkup(
		createElement(ProductGallery, {
			images: [{ url: "/one.webp", alt: "Epos" }],
			productName: "Epos",
		}),
	);
	expect(html.match(/<button/g)).toHaveLength(1);
	expect(html).toContain('aria-haspopup="dialog"');
	expect(html).not.toContain('aria-current="true"');
});

it("keeps the first photo and both swipe neighbours large and reuses thumbnails for distant slides", () => {
	const images = Array.from({ length: 6 }, (_, i) => ({ url: "/photo-" + i + ".webp", alt: "Epos " + i }));
	const html = renderToStaticMarkup(createElement(ProductGallery, { images, productName: "Epos" }));
	const sizes = Array.from(html.matchAll(/<img [^>]*?sizes="([^"]+)"/g), (match) => match[1]);
	expect(sizes).toHaveLength(12);
	const [first] = sizes;
	const thumbnail = sizes[6];
	expect(first).toContain("700px");
	expect(thumbnail).toContain("100px");
	expect(sizes.slice(0, 6)).toEqual([first, first, thumbnail, thumbnail, thumbnail, first]);
});
