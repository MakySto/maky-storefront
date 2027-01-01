import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { ProductGallery } from "./product-gallery";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

it("renders and preloads previews, and asks for a stored file only as the optimizer's widest candidate", () => {
	const images = [1, 2].map((id) => ({
		url: `/preview-${id}.webp`,
		originalUrl: `/original-${id}.jpg`,
		alt: `Fotografia ${id}`,
	}));
	const html = renderToStaticMarkup(createElement(ProductGallery, { images, productName: "Discovery" }));

	expect(html).toContain("preview-1.webp");
	expect(html).toContain("preview-2.webp");
	// The stored file itself can be megabytes: it is loaded by the lightbox, when a customer zooms in.
	expect(html).not.toContain('="/original-');
	const fromStored = [...html.matchAll(/url=%2Foriginal-\d\.jpg&amp;w=(\d+)/g)].map((match) =>
		Number(match[1]),
	);
	expect(fromStored.length).toBeGreaterThan(0);
	expect(Math.min(...fromStored)).toBeGreaterThan(1200);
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
	"keeps every photograph's text in the HTML and the rail to one viewport plus a spare (%i photos)",
	(count) => {
		const images = Array.from({ length: count }, (_, i) => ({
			url: "/photo-" + i + ".webp",
			alt: "Epos " + i,
		}));
		const html = renderToStaticMarkup(createElement(ProductGallery, { images, productName: "Epos" }));
		const tags = html.match(/<img [^>]+>/g) ?? [];
		const slides = tags.slice(0, count);
		const rail = tags.slice(count);
		expect(rail).toHaveLength(Math.min(count, 9));
		for (const [index, tag] of slides.entries()) {
			expect(tag).toContain("photo-" + index + ".webp");
			expect(tag).toContain(`alt="Epos ${index}"`);
			// The first photo and one swipe either way are large. The rest share the rail's candidate and stay lazy.
			const near = index <= 1 || index === count - 1;
			expect(tag).toContain(near ? "700px" : "calc(20vw - 16px)");
			if (index > 0) expect(tag).toContain('loading="lazy"');
		}
		for (const [index, tag] of rail.entries()) {
			expect(tag).toContain("photo-" + index + ".webp");
			expect(tag).toContain('alt=""');
			expect(tag).toContain("calc(20vw - 16px)");
		}
		expect(tags.filter((tag) => /fetchpriority="high"/i.test(tag))).toEqual([tags[0]]);
		expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(count);
	},
);
