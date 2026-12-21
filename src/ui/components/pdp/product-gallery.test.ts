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

it.each([3, 6, 9, 18])(
	"renders two full-size neighbours and at most one rail viewport plus a spare (%i photos)",
	(count) => {
		const images = Array.from({ length: count }, (_, i) => ({
			url: "/photo-" + i + ".webp",
			alt: "Epos " + i,
		}));
		const html = renderToStaticMarkup(createElement(ProductGallery, { images, productName: "Epos" }));
		const tags = html.match(/<img [^>]+>/g) ?? [];
		expect(tags).toHaveLength(3 + Math.min(count, 9));
		expect(tags.slice(0, 3).map((tag) => tag.match(/photo-(\d+)\.webp/)?.[1])).toEqual([
			"0",
			"1",
			String(count - 1),
		]);
		for (const tag of tags.slice(0, 3)) expect(tag).toContain("700px");
		for (const [index, tag] of tags.slice(3).entries()) {
			expect(tag).toContain("photo-" + index + ".webp");
			expect(tag).toContain("calc(20vw - 16px)");
		}
		expect(tags.filter((tag) => /fetchpriority="high"/i.test(tag))).toEqual([tags[0]]);
		expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(count);
	},
);
