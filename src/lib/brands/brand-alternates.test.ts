import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const stocked = vi.hoisted(() => ({ byChannel: {} as Record<string, string[] | "fault" | "hang"> }));
vi.mock("./catalog", () => ({
	stockedBrandSlugs: async (channel: string) => {
		const held = stocked.byChannel[channel];
		if (held === "fault") throw new Error("[Brands] counts unavailable");
		if (held === "hang") return new Promise(() => undefined);
		return new Set(held ?? []);
	},
}));

const { brandAlternates } = await import("./brand-alternates");

/**
 * `/sk/znacky/nordrive` and `/cz/znacky/nordrive` named no one (audit of 2026-12-13, M-23). The cluster is the
 * indexable markets whose channel sells the maker, in the markets' own locales, and it is all or nothing.
 */

beforeEach(() => {
	vi.stubEnv("MAKY_LIVE_MARKETS", "sk,cz,de,at,us,ca");
	vi.stubEnv("MAKY_INDEXABLE_MARKETS", "sk,cz,de,at,us,ca");
	stocked.byChannel = {};
});

afterEach(() => vi.unstubAllEnvs());

describe("the maker's page in other markets", () => {
	it("names the markets that sell the maker, each in its own locale, with the market's own word for the route", async () => {
		stocked.byChannel = {
			"sk-eur": ["nordrive", "thule"],
			"cz-czk": ["nordrive"],
			"de-eur": ["thule"],
			"at-eur": ["nordrive", "thule"],
			"us-usd": ["thule"],
			"ca-cad": ["nordrive"],
		};
		const languages = await brandAlternates("sk", "nordrive");
		expect(Object.keys(languages ?? {})).toEqual(["sk-SK", "cs-CZ", "de-AT", "en-CA", "x-default"]);
		expect(languages?.["sk-SK"]).toMatch(/\/sk\/znacky\/nordrive$/);
		expect(languages?.["cs-CZ"]).toMatch(/\/cz\/znacky\/nordrive$/);
		expect(languages?.["de-AT"]).toMatch(/\/at\//);
		expect(languages?.["en-CA"]).toMatch(/\/ca\//);
		expect(languages?.["x-default"]).toBe(languages?.["sk-SK"]);
	});

	it("keeps Germany and Austria, and the USA and Canada, apart", async () => {
		stocked.byChannel = {
			"sk-eur": ["thule"],
			"de-eur": ["thule"],
			"at-eur": ["thule"],
			"us-usd": ["thule"],
			"ca-cad": ["thule"],
		};
		const languages = await brandAlternates("at", "thule");
		expect(languages).toMatchObject({
			"de-DE": expect.stringContaining("/de/"),
			"de-AT": expect.stringContaining("/at/"),
		});
		expect(languages).toMatchObject({
			"en-US": expect.stringContaining("/us/"),
			"en-CA": expect.stringContaining("/ca/"),
		});
	});

	it("is the same cluster from every page in it", async () => {
		stocked.byChannel = { "sk-eur": ["nordrive"], "cz-czk": ["nordrive"] };
		expect(await brandAlternates("cz", "nordrive")).toEqual(await brandAlternates("sk", "nordrive"));
	});

	it("says nothing for a maker only one market sells: a cluster of one", async () => {
		stocked.byChannel = { "sk-eur": ["nordrive"], "cz-czk": ["thule"] };
		expect(await brandAlternates("sk", "nordrive")).toBeUndefined();
	});

	it("leaves out a market that is live but not cleared for indexing", async () => {
		vi.stubEnv("MAKY_INDEXABLE_MARKETS", "sk,cz");
		stocked.byChannel = { "sk-eur": ["nordrive"], "cz-czk": ["nordrive"], "de-eur": ["nordrive"] };
		expect(Object.keys((await brandAlternates("sk", "nordrive")) ?? {})).toEqual([
			"sk-SK",
			"cs-CZ",
			"x-default",
		]);
		// A page that is not itself indexable nominates no cluster.
		expect(await brandAlternates("de", "nordrive")).toBeUndefined();
	});

	it("says nothing when any market's list cannot be read: half a cluster is ignored whole", async () => {
		stocked.byChannel = { "sk-eur": ["nordrive"], "cz-czk": ["nordrive"], "de-eur": "fault" };
		expect(await brandAlternates("sk", "nordrive")).toBeUndefined();
	});

	it("says nothing, and does not wait for ever, when a market's list is slow", async () => {
		stocked.byChannel = { "sk-eur": ["nordrive"], "cz-czk": ["nordrive"], "de-eur": "hang" };
		const started = Date.now();
		expect(await brandAlternates("sk", "nordrive", 20)).toBeUndefined();
		expect(Date.now() - started).toBeLessThan(1000);
	});
});
