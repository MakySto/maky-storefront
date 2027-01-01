import { isValidElement, type ReactElement } from "react";
import { expect, it, vi } from "vitest";
import { HERO_SCENERY } from "@/config/storefront-imagery";

const { photo, showcase } = vi.hoisted(() => ({ photo: vi.fn(), showcase: vi.fn() }));
vi.mock("@/lib/homepage/scenery", () => ({
	getSceneryOrNone: async () => null,
	heroImage: photo,
	heroWithPhoto: (_: unknown, key: string) => key,
}));
vi.mock("@/lib/homepage/showcase", () => ({ getHeroShowcaseOrNone: showcase }));
vi.mock("@/lib/homepage/season", () => ({ chainSeasonNow: async () => true }));
vi.mock("@/lib/market-assortment", async (load) => ({
	...(await load<typeof import("@/lib/market-assortment")>()),
	getMarketAssortment: async (channel: string) => ({
		state: "known",
		categories: new Set(channel === "sk-eur" ? ["stresne-boxy"] : ["snehove-retaze"]),
	}),
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

it.each([
	["sk-eur", "roofBox", "saleor"],
	["de-eur", "winter", "cms"],
] as const)(
	"starts one %s hero lookup before the lower sections render and passes it to the card",
	async (channel, key, source) => {
		const { default: Page } = await import("./page");
		const { HeroSection, HeroProductCard } = await import("@/ui/components/homepage");
		photo.mockReturnValueOnce({ source });
		const pending = Promise.resolve(null);
		showcase.mockClear().mockReturnValueOnce(pending);
		const tree = await Page({ params: Promise.resolve({ channel }) });
		expect(showcase).toHaveBeenCalledExactlyOnceWith(channel, HERO_SCENERY[key].photo.productId);
		const hero = (tree.props.children as ReactElement[]).find(
			(e) => isValidElement(e) && e.type === HeroSection,
		);
		const { productCard } = hero!.props as {
			productCard: ReactElement<Parameters<typeof HeroProductCard>[0]>;
		};
		expect(productCard.props.showcase).toBe(pending);
		expect(productCard.props.showsProduct).toBe(source === "saleor");
		expect(await HeroProductCard(productCard.props)).toBeNull();
		expect(showcase).toHaveBeenCalledOnce();
	},
);

it("does not reserve a Saleor slot for a hero without a photo", async () => {
	const { default: Page } = await import("./page");
	photo.mockReturnValueOnce(null);
	showcase.mockClear();
	await Page({ params: Promise.resolve({ channel: "sk-eur" }) });
	expect(showcase).not.toHaveBeenCalled();
});
