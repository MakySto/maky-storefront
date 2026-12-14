import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
	getTranslations: async () => (key: string) => key,
}));

const { generateMetadata } = await import("./page");

/**
 * `/products`, the market's main listing: page two named page one as its canonical (audit of 2026-12-13,
 * M-07), which the categories never did; a page reached by "previous" is kept out of the index (M-08).
 */

const metaFor = (searchParams: Record<string, string | undefined>, channel = "sk-eur") =>
	generateMetadata({ params: Promise.resolve({ channel }), searchParams: Promise.resolve(searchParams) });

beforeEach(() => {
	vi.stubEnv("MAKY_LIVE_MARKETS", "sk,cz,de");
	vi.stubEnv("MAKY_INDEXABLE_MARKETS", "sk,cz,de");
});
afterEach(() => vi.unstubAllEnvs());

describe("the metadata of /products", () => {
	it("is the bare address with the other markets for the first page", async () => {
		const meta = await metaFor({});
		expect(meta.alternates?.canonical).toMatch(/\/sk\/products$/);
		expect(Object.keys(meta.alternates?.languages ?? {})).toContain("x-default");
		expect(meta.robots).toBeUndefined();
	});

	it("is its own canonical for a page reached by next, in the form the pagination link has, with no counterparts", async () => {
		const meta = await metaFor({ cursor: "WyJhIiwgIjEyIl0=", direction: "next" });
		expect(String(meta.alternates?.canonical)).toMatch(
			/\/sk\/products\?cursor=WyJhIiwgIjEyIl0%3D&direction=next$/,
		);
		expect(meta.alternates?.languages).toBeUndefined();
		expect(meta.robots).toBeUndefined();
	});

	it("points a re-ordered or narrowed list at the bare address", async () => {
		for (const searchParams of [
			{ sort: "price-asc" },
			{ cursor: "abc", direction: "next", sort: "price-asc" },
			{ vehicle: "1" },
		]) {
			const meta = await metaFor(searchParams);
			expect(String(meta.alternates?.canonical), JSON.stringify(searchParams)).toMatch(/\/sk\/products$/);
		}
	});

	it("keeps a page reached by previous out of the index, links followed, with no canonical", async () => {
		const meta = await metaFor({ cursor: "abc", direction: "prev" });
		expect(meta.robots).toEqual({ index: false, follow: true, googleBot: { index: false, follow: true } });
		expect(meta.alternates).toBeUndefined();
	});
});
