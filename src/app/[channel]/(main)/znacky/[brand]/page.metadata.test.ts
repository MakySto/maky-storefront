import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
	getTranslations: async () => (key: string) => key,
}));

const { alternates } = vi.hoisted(() => ({ alternates: vi.fn() }));
vi.mock("@/lib/brands/brand-alternates", () => ({ brandAlternates: alternates }));
vi.mock("@/lib/brands/catalog", () => ({
	getBrand: async (_channel: string, slug: string) =>
		slug === "nordrive"
			? {
					slug,
					name: "Nordrive",
					productCount: 5,
					approved: true,
					logo: null,
					heroImage: null,
					shortDescription: null,
				}
			: null,
}));
vi.mock("@/lib/brands/brand-categories", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/brands/brand-categories")>()),
	getBrandCategories: async () => [],
}));

const { generateMetadata } = await import("./page");

/**
 * A maker's page: the maker in the other markets that sell it (M-23), and a page reached by "previous" kept
 * out of the index (M-08) (audit of 2026-12-13).
 */

const metaFor = (searchParams: Record<string, string | undefined>, channel = "sk-eur", brand = "nordrive") =>
	generateMetadata({
		params: Promise.resolve({ channel, brand }),
		searchParams: Promise.resolve(searchParams),
	});

const CLUSTER = {
	"sk-SK": "https://maky.store/sk/znacky/nordrive",
	"cs-CZ": "https://maky.store/cz/znacky/nordrive",
};

beforeEach(() => {
	alternates.mockReset().mockResolvedValue(CLUSTER);
});
afterEach(() => vi.unstubAllEnvs());

describe("the metadata of a maker's page", () => {
	it("names the maker in the other markets that sell it, asked for the page's own market", async () => {
		const meta = await metaFor({}, "cz-czk");
		expect(alternates).toHaveBeenCalledWith("cz", "nordrive");
		expect(meta.alternates?.languages).toEqual(CLUSTER);
		expect(String(meta.alternates?.canonical)).toMatch(/\/cz\/znacky\/nordrive$/);
	});

	it("names none when there are none to name", async () => {
		alternates.mockResolvedValue(undefined);
		expect((await metaFor({})).alternates?.languages).toBeUndefined();
	});

	it("names none on a later page: another market's page two holds other products", async () => {
		const meta = await metaFor({ cursor: "abc", direction: "next" });
		expect(alternates).not.toHaveBeenCalled();
		expect(meta.alternates?.languages).toBeUndefined();
		expect(String(meta.alternates?.canonical)).toMatch(/\/sk\/znacky\/nordrive\?cursor=abc&direction=next$/);
	});

	it("keeps a page reached by previous out of the index, links followed, with no canonical and no counterparts", async () => {
		const meta = await metaFor({ cursor: "abc", direction: "prev" });
		expect(meta.robots).toEqual({ index: false, follow: true, googleBot: { index: false, follow: true } });
		expect(meta.alternates).toBeUndefined();
		expect(alternates).not.toHaveBeenCalled();
	});

	it("is noindex with no alternates for a maker the market does not sell", async () => {
		const meta = await metaFor({}, "sk-eur", "unknown");
		expect(meta.robots).toEqual({ index: false, follow: true });
		expect(meta.alternates).toBeUndefined();
	});
});
