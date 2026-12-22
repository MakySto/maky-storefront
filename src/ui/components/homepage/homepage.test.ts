import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
	getTranslations:
		async ({ namespace }: { namespace: string }) =>
		(key: string, values?: { count: number }) =>
			[namespace, key, values?.count].filter(Boolean).join("."),
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useParams: () => ({ channel: "sk-eur" }) }));
vi.mock("next/image", () => ({
	default: ({ src }: { src: string }) => createElement("img", { src, alt: "" }),
}));
const getBrands = vi.fn();
vi.mock("@/lib/brands/catalog", () => ({
	getBrands: (...args: unknown[]) => getBrands(...args) as unknown,
	HOMEPAGE_BRAND_SLUGS: ["thule", "yakima"],
}));
const { BrandsStrip } = await import("./brands-strip");
const { CategoryGrid } = await import("./category-grid");
const { HeroSection } = await import("./hero-section");

describe("homepage entrances", () => {
	const channel = "sk-eur";
	const hero = {
		channel,
		photo: null,
		look: { kind: "scene", warm: false },
		productCard: "product link",
		vehicle: "car selector",
	} as const;
	it("has no dead anchor or product caption without a grid or a photo", async () => {
		const html = renderToStaticMarkup(
			await HeroSection({
				...hero,
				hasCategories: false,
				assortment: { state: "known", categories: new Set(["stresne-nosice"]) },
			}),
		);
		expect(html).toContain("home.heroTitleRoofRacks");
		expect(html).toContain("car selector");
		expect(html).not.toContain('href="#categories"');
		expect(html).not.toContain("product link");
	});
	it("shows a single heading and the vehicle-independent path into the catalogue", async () => {
		const html = renderToStaticMarkup(
			await HeroSection({
				...hero,
				hasCategories: true,
				vehicle: null,
				assortment: { state: "unknown" },
				photo: { url: "/hero.jpg", position: "center", mobilePosition: "center", source: "saleor" },
			}),
		);
		expect(html.match(/<h1\b/g)).toHaveLength(1);
		expect(html).toContain('href="#categories"');
		expect(html).toContain("product link");
	});
	it("keeps all offered links and their pictograms while the photos load", () => {
		const offered = ["stresne-nosice", "nosice-bicyklov"];
		const html = renderToStaticMarkup(createElement(CategoryGrid, { photos: null, offered }));
		for (const slug of offered) expect(html).toContain('href="/sk/' + slug + '"');
		expect(html.match(/<a /g)).toHaveLength(2);
		expect(html.match(/viewBox="0 0 40 32"/g)).toHaveLength(2);
		expect(
			renderToStaticMarkup(createElement(CategoryGrid, { photos: null, offered: offered.slice(0, 1) })),
		).toBe("");
	});
	it("links only approved makers available here and prints their local counts", async () => {
		getBrands.mockResolvedValueOnce([
			{ slug: "thule", name: "Thule", productCount: 13, logo: null },
			{ slug: "other", name: "Other", productCount: 25, logo: null },
		]);
		const html = renderToStaticMarkup(await BrandsStrip({ channel }));
		// The strip never holds the page for a market that has not been counted yet.
		expect(getBrands).toHaveBeenCalledWith(channel, { waitBriefly: true });
		expect(html).toContain('href="/sk/znacky/thule"');
		expect(html).toContain("brands.productCount.13");
		expect(html).not.toMatch(/znacky\/(other|yakima)/);
	});
	it("does not reserve a strip for an empty brand list", async () => {
		getBrands.mockResolvedValueOnce([]);
		expect(await BrandsStrip({ channel })).toBeNull();
	});
});
