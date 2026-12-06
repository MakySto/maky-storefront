import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
	getTranslations:
		async ({ namespace }: { namespace: string }) =>
		(key: string, values?: Record<string, unknown>) =>
			`${namespace}.${key}${values ? JSON.stringify(values) : ""}`,
}));
vi.mock("next/image", () => ({
	default: (props: { src: string }) => createElement("img", { src: props.src, alt: "" }),
}));
vi.mock("next/link", () => ({
	default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) =>
		createElement("a", { href, className }, children),
}));
vi.mock("@/ui/components/vehicle/tyre-size-launcher", () => ({
	TyreSizeLauncher: ({ label }: { label: string }) => createElement("button", { type: "button" }, label),
}));
const readTyreShelfOffer = vi.fn();
vi.mock("@/lib/tyre-size/size-page-route", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/tyre-size/size-page-route")>()),
	readTyreShelfOffer: (channel: string) => readTyreShelfOffer(channel) as unknown,
}));

const { WinterChainsBand } = await import("./winter-chains-band");
const { offeredTyreRims } = await import("@/lib/tyre-size/size-pages");

const render = async (props: Parameters<typeof WinterChainsBand>[0]) => {
	const element = await WinterChainsBand(props);
	return element ? renderToStaticMarkup(element) : null;
};

/**
 * The winter band is seasonal and leads only somewhere real: the rims are pages of the market's
 * own shelf, and a market without the shelf or out of season gets nothing at all.
 */
describe("WinterChainsBand", () => {
	beforeEach(() => {
		readTyreShelfOffer.mockReset();
		readTyreShelfOffer.mockResolvedValue(null);
	});

	it("is absent out of season, where the market does not sell the chains, and in a market without the shelf", async () => {
		expect(await render({ channel: "sk-eur", inSeason: false, offered: true, photo: null })).toBeNull();
		expect(await render({ channel: "sk-eur", inSeason: true, offered: false, photo: null })).toBeNull();
		expect(await render({ channel: "us-usd", inSeason: true, offered: true, photo: null })).toBeNull();
		expect(readTyreShelfOffer).not.toHaveBeenCalled();
	});

	it("links every rim of the shelf's directory to its page in the market, plus the size entry and the whole shelf", async () => {
		const html = await render({ channel: "de-eur", inSeason: true, offered: true, photo: null });
		expect(html).not.toBeNull();
		const rims = offeredTyreRims(null);
		expect(rims.length).toBeGreaterThan(0);
		for (const rim of rims) expect(html).toContain(`/${rim.slug}"`);
		expect(html).toContain('href="/de/');
		expect(html).toContain("tyreSize.fitEnter");
		expect(html).toContain("tyrePages.allChains");
		// Amber, the seasonal highlight; never the purchase green.
		expect(html).toContain("bg-promo-bg");
		expect(html).not.toMatch(/bg-cta\b/);
	});

	it("shows only the rims the channel sells, and nothing when it sells none", async () => {
		readTyreShelfOffer.mockResolvedValue({ products: [], onSale: new Set<string>() });
		expect(await render({ channel: "sk-eur", inSeason: true, offered: true, photo: null })).toBeNull();
	});

	it("falls back to the sealed directory when the shop cannot be asked", async () => {
		readTyreShelfOffer.mockRejectedValue(new Error("saleor down"));
		const html = await render({ channel: "sk-eur", inSeason: true, offered: true, photo: null });
		expect(html).toContain("tyrePages.directoryHeading");
	});
});
