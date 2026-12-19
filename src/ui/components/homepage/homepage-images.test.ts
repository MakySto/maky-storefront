import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getHomeCategoryImages } from "@/lib/homepage/showcase";
import { ProductGrid } from "@/ui/components/plp/product-grid";
import { CategoryGridPhotos } from "./category-grid-photos";
import { FeaturedShowcase } from "./featured-showcase";
import { HeroSection } from "./hero-section";

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
	getTranslations: async () => (key: string) => key,
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useParams: () => ({ channel: "sk-eur" }) }));
vi.mock("@/lib/homepage/showcase", () => ({ getHomeCategoryImages: vi.fn() }));
vi.mock("@/ui/components/plp/actions", () => ({ addListingItemToCartAction: vi.fn() }));

const channel = "sk-eur";
const offered = ["stresne-nosice", "stresne-boxy"];
const scene = { url: "/hero.webp", position: "center", mobilePosition: "center", source: "cms" } as const;
const tiles = {
	"stresne-nosice": { ...scene, url: "/rack.webp" },
	"stresne-boxy": { ...scene, url: "/box.webp" },
};
const cards = [1, 2].map((id) => ({
	id: String(id),
	name: "Product " + id,
	slug: "product-" + id,
	channel,
	image: "/card-" + id + ".webp",
	price: 280,
	currency: "EUR",
	href: "/sk/product-" + id,
	isPurchasable: true,
}));

const imagePreloads = (html: string) => html.match(/<link [^>]*as="image"[^>]*>/gi) ?? [];

describe("homepage photo priorities", () => {
	beforeEach(() => {
		vi.mocked(getHomeCategoryImages).mockReset();
	});

	it.each(["scene", "cutout"] as const)(
		"preloads only the %s hero above tiles and featured products",
		async (kind) => {
			const hero = await HeroSection({
				channel,
				hasCategories: true,
				assortment: { state: "unknown" },
				photo: scene,
				look: { kind, warm: false },
			});
			const categories = await CategoryGridPhotos({ channel, offered, tiles });
			const featured = createElement(FeaturedShowcase, {
				all: cards,
				tabs: [],
				allLabel: "All",
				tabsLabel: "Products",
			});
			const html = renderToStaticMarkup(createElement(Fragment, null, hero, categories, featured));
			const preloads = imagePreloads(html);
			expect(preloads).toHaveLength(1);
			expect(preloads[0]).toContain("hero.webp");
			expect(preloads[0]).toMatch(/fetchpriority="high"/i);
			expect(html.match(/<img [^>]*loading="lazy"/g)).toHaveLength(4);
			expect(getHomeCategoryImages).not.toHaveBeenCalled();
		},
	);

	it("retains the first card preload on actual listing pages", () => {
		const html = renderToStaticMarkup(createElement(ProductGrid, { products: cards, columns: "listing" }));
		const preloads = imagePreloads(html);
		expect(preloads).toHaveLength(1);
		expect(preloads[0]).toContain("card-1.webp");
	});

	it("fetches missing category photos once, keeping the owner's and omitting unrelated markets' images", async () => {
		vi.mocked(getHomeCategoryImages).mockResolvedValue({
			"stresne-nosice": "/unused-rack.webp",
			"stresne-boxy": "/studio.webp",
			"nosice-bicyklov": "/hidden.webp",
		});
		const grid = await CategoryGridPhotos({
			channel,
			offered,
			tiles: { "stresne-nosice": tiles["stresne-nosice"] },
		});
		expect(getHomeCategoryImages).toHaveBeenCalledTimes(1);
		expect(getHomeCategoryImages).toHaveBeenCalledWith(channel, ["stresne-boxy"]);
		expect(grid?.props).not.toHaveProperty("photos.nosice-bicyklov");
		const html = renderToStaticMarkup(grid);
		expect(html).toContain("rack.webp");
		expect(html).toContain("studio.webp");
		expect(html).not.toMatch(/unused-rack|hidden\.webp/);
	});

	it("never requests category photos for a grid with no choice", async () => {
		expect(await CategoryGridPhotos({ channel, offered: ["stresne-nosice"] })).toBeNull();
		expect(getHomeCategoryImages).not.toHaveBeenCalled();
	});
});
