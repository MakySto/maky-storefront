import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { liveMarkets } from "@/lib/market-state";
import { cacheLife } from "next/cache";
import { FAULT_CACHE_LIFE } from "@/lib/cache-fault";
import { executePublicGraphQL, executeRawGraphQL } from "@/lib/graphql";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL: vi.fn(), executeRawGraphQL: vi.fn() }));
vi.mock("@/lib/cms/brands", () => ({ getCmsBrands: vi.fn() }));

const { mergeBrands, HOMEPAGE_BRAND_SLUGS, stockedBrandSlugs, createBrandWarmup, __forgetBrandMakers } =
	await import("./catalog");

const logo = {
	id: "1",
	url: "https://cms-media.maky.store/media/thule.png",
	alt: "Thule",
	width: 400,
	height: 120,
	mimeType: "image/png",
	sizes: {},
	focalX: 50,
	focalY: 50,
};

describe("brand catalogue", () => {
	it("lists Saleor's makers alphabetically, dressed with the Payload entry of the same slug", () => {
		const brands = mergeBrands(
			[
				{ slug: "yakima", name: "Yakima", productCount: 4 },
				{ slug: "thule", name: "Thule", productCount: 40 },
				{ slug: "kjust", name: "KJUST", productCount: 24 },
			],
			[
				{
					slug: "thule",
					name: "THULE (CMS spelling)",
					shortDescription: "Švédska značka.",
					logo,
					heroImage: null,
				},
				{ slug: "dometic", name: "Dometic", shortDescription: null, logo: null, heroImage: null },
			],
		);
		expect(brands.map((brand) => brand.slug)).toEqual(["kjust", "thule", "yakima"]);
		const thule = brands.find((brand) => brand.slug === "thule")!;
		// Saleor's name stays: it is what the product cards print.
		expect(thule).toMatchObject({
			name: "Thule",
			productCount: 40,
			approved: true,
			shortDescription: "Švédska značka.",
		});
		expect(thule.logo?.url).toBe(logo.url);
		expect(brands.find((brand) => brand.slug === "kjust")?.approved).toBe(false);
		// A Payload entry with no Saleor maker gets no page.
		expect(brands.some((brand) => brand.slug === "dometic")).toBe(false);
	});

	it("promotes only the makers CLAUDE.md §6 approves for the homepage", () => {
		expect(HOMEPAGE_BRAND_SLUGS).toEqual([
			"thule",
			"yakima",
			"menabo",
			"nordrive",
			"peruzzo",
			"pro-user",
			"spinder",
			"green-valley",
			"snowdrive",
			"dac",
		]);
		for (const banned of ["cruz", "hak-system", "galia", "oris", "jaeger", "dometic", "ikamper"]) {
			expect(HOMEPAGE_BRAND_SLUGS).not.toContain(banned);
		}
	});
});

describe("the makers a market sells, read from Saleor", () => {
	const SK = "sk-eur";
	const makers = (...slugs: string[]) => ({
		ok: true as const,
		data: {
			attribute: { choices: { edges: slugs.map((slug) => ({ node: { slug, name: slug.toUpperCase() } })) } },
		},
	});
	const counts = (...totals: number[]) => ({
		ok: true as const,
		data: Object.fromEntries(totals.map((totalCount, index) => [`b${index}`, { totalCount }])),
	});
	const down = { ok: false as const, error: { type: "network", message: "BrandCounts: Failed to execute" } };

	beforeEach(() => {
		vi.clearAllMocks();
		__forgetBrandMakers();
		vi.spyOn(console, "warn").mockImplementation(() => {});
	});

	it("sends the counts through the shared queue with a deadline of their own, and keeps only stocked makers", async () => {
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule", "yakima") as never);
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(7, 0) as never);

		expect([...(await stockedBrandSlugs(SK))]).toEqual(["thule"]);

		expect(executeRawGraphQL).not.toHaveBeenCalled();
		const [document, options] = vi.mocked(executePublicGraphQL).mock.calls[1]!;
		expect(String(document)).toContain("query BrandCounts");
		expect(options).toMatchObject({ variables: { channel: SK }, retry: false });
		expect(options.signal).toBeInstanceOf(AbortSignal);
	});

	it("does not send a query without a single count when Saleor holds no maker", async () => {
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers() as never);

		expect((await stockedBrandSlugs(SK)).size).toBe(0);
		expect(executePublicGraphQL).toHaveBeenCalledTimes(1);
	});

	it("shows the last answer at once when it is stale, asks again behind it, and has the entry expire within seconds", async () => {
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(3) as never);
		await stockedBrandSlugs(SK);
		vi.mocked(executePublicGraphQL).mockClear();

		// The process's answer is older than it may stand in for asking again.
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.now() + 20 * 60_000);
		try {
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule", "yakima") as never);
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(3, 5) as never);
			vi.mocked(cacheLife).mockClear();

			// The visitor is answered from what the process holds, not after Saleor has counted again.
			expect([...(await stockedBrandSlugs(SK))]).toEqual(["thule"]);
			expect(vi.mocked(cacheLife).mock.calls.at(-1)?.[0]).toEqual(FAULT_CACHE_LIFE);

			// The new answer arrives behind it, and the next read has it.
			await vi.waitFor(() => expect(executePublicGraphQL).toHaveBeenCalledTimes(2));
			await vi.waitFor(async () => expect([...(await stockedBrandSlugs(SK))]).toEqual(["thule", "yakima"]));
		} finally {
			vi.useRealTimers();
		}
	});

	it("keeps showing the last answer when the read behind it fails, and leaves the market alone for a minute", async () => {
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(3) as never);
		await stockedBrandSlugs(SK);
		vi.mocked(executePublicGraphQL).mockClear();

		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.now() + 20 * 60_000);
		try {
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(down as never);
			expect([...(await stockedBrandSlugs(SK))]).toEqual(["thule"]);
			await vi.waitFor(() => expect(executePublicGraphQL).toHaveBeenCalledTimes(2));

			vi.mocked(executePublicGraphQL).mockClear();
			for (let i = 0; i < 5; i += 1) expect([...(await stockedBrandSlugs(SK))]).toEqual(["thule"]);
			expect(executePublicGraphQL).not.toHaveBeenCalled();

			// After the pause it is asked once more.
			vi.setSystemTime(Date.now() + 61_000);
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(4) as never);
			await stockedBrandSlugs(SK);
			await vi.waitFor(() => expect(executePublicGraphQL).toHaveBeenCalledTimes(2));
		} finally {
			vi.useRealTimers();
		}
	});

	it("asks the counts a dozen makers at a time, one request after the other, and stops at the first that fails", async () => {
		const slugs = Array.from({ length: 30 }, (_, i) => `maker-${i}`);
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers(...slugs) as never);
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(...Array(12).fill(1)) as never);
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(down as never);

		await expect(stockedBrandSlugs(SK)).rejects.toThrow("[Brands] counts unavailable");

		// The list, the first twelve, the second twelve (failed) — and not the last six.
		expect(executePublicGraphQL).toHaveBeenCalledTimes(3);
		const [first, second] = [1, 2].map((call) =>
			String(vi.mocked(executePublicGraphQL).mock.calls[call]![0]),
		);
		expect(first.match(/totalCount/g)).toHaveLength(12);
		expect(first).toContain('values: ["maker-0"]');
		expect(second).toContain('values: ["maker-12"]');
	});

	it("does not ask a market again within the minute after a failure, from a request or the warm-up", async () => {
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(down as never);
		await expect(stockedBrandSlugs(SK)).rejects.toThrow();
		vi.mocked(executePublicGraphQL).mockClear();

		await expect(stockedBrandSlugs(SK)).rejects.toThrow("[Brands] counts unavailable");
		await createBrandWarmup(0)(liveMarkets());
		expect(executePublicGraphQL).not.toHaveBeenCalled();
	});

	it("never counts more than two markets at the same moment", async () => {
		let running = 0;
		let overlap = 0;
		vi.mocked(executePublicGraphQL).mockImplementation((async (document: unknown) => {
			running += 1;
			overlap = Math.max(overlap, running);
			await new Promise((resolve) => setTimeout(resolve, 5));
			running -= 1;
			return String(document).includes("BrandCounts") ? counts(1) : makers("thule");
		}) as never);

		const markets = ["sk-eur", "cz-czk", "de-eur", "at-eur", "pl-pln", "hu-huf"];
		await Promise.all(markets.map((channel) => stockedBrandSlugs(channel)));
		expect(overlap).toBeLessThanOrEqual(2);
		expect(executePublicGraphQL).toHaveBeenCalledTimes(markets.length * 2);
	});

	it("throws, as before, where no earlier answer exists — an outage is not 'this shop has no brands'", async () => {
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(down as never);

		await expect(stockedBrandSlugs(SK)).rejects.toThrow(
			"[Brands] counts unavailable: BrandCounts: Failed to execute",
		);
	});

	it("is not asked again within the ten minutes it stands in for asking", async () => {
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(3) as never);
		await stockedBrandSlugs(SK);
		vi.mocked(executePublicGraphQL).mockClear();

		expect([...(await stockedBrandSlugs(SK))]).toEqual(["thule"]);
		expect(executePublicGraphQL).not.toHaveBeenCalled();
	});

	it("does not hold the homepage for a market nobody has counted, and has the makers for the next visitor", async () => {
		vi.useFakeTimers();
		try {
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
			let answer!: (value: unknown) => void;
			vi.mocked(executePublicGraphQL).mockReturnValueOnce(
				new Promise((resolve) => (answer = resolve)) as never,
			);
			vi.mocked(cacheLife).mockClear();

			const homepage = expect(stockedBrandSlugs(SK, { waitBriefly: true })).rejects.toThrow("still counting");
			// A page that needs the answer waits for the same count.
			const brandPage = stockedBrandSlugs(SK);
			await vi.advanceTimersByTimeAsync(1_500);
			await homepage;
			expect(vi.mocked(cacheLife).mock.calls.at(-1)?.[0]).toEqual(FAULT_CACHE_LIFE);

			answer(counts(7));
			expect([...(await brandPage)]).toEqual(["thule"]);
			expect([...(await stockedBrandSlugs(SK, { waitBriefly: true }))]).toEqual(["thule"]);
			expect(executePublicGraphQL).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it("remembers a stale list for seconds on the homepage too, not for the hour of an entry around it", async () => {
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(3) as never);
		await stockedBrandSlugs(SK);
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.now() + 20 * 60_000);
		try {
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule", "yakima") as never);
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(0, 5) as never);
			vi.mocked(cacheLife).mockClear();
			expect([...(await stockedBrandSlugs(SK, { waitBriefly: true }))]).toEqual(["thule"]);
			// One entry. In a second one around it, `cacheLife("hours")` would win over the inner one's seconds.
			expect(vi.mocked(cacheLife).mock.calls).toEqual([["hours"], [FAULT_CACHE_LIFE]]);
			await vi.waitFor(async () =>
				expect([...(await stockedBrandSlugs(SK, { waitBriefly: true }))]).toEqual(["yakima"]),
			);
		} finally {
			vi.useRealTimers();
		}
	});

	it("waits for the counts in a build, whose pages are served for hours", async () => {
		vi.useFakeTimers();
		vi.stubEnv("NEXT_PHASE", "phase-production-build");
		try {
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
			vi.mocked(executePublicGraphQL).mockReturnValueOnce(
				new Promise((resolve) => setTimeout(resolve, 4_000, counts(7))) as never,
			);
			vi.mocked(cacheLife).mockClear();

			const page = stockedBrandSlugs(SK, { waitBriefly: true });
			await vi.advanceTimersByTimeAsync(4_000);
			expect([...(await page)]).toEqual(["thule"]);
			expect(vi.mocked(cacheLife).mock.calls).toEqual([["hours"]]);
		} finally {
			vi.unstubAllEnvs();
			vi.useRealTimers();
		}
	});

	it("gives the homepage a first count that arrives in time, and leaves no timer behind", async () => {
		vi.useFakeTimers();
		try {
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule", "yakima") as never);
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(7, 0) as never);
			expect([...(await stockedBrandSlugs(SK, { waitBriefly: true }))]).toEqual(["thule"]);
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it("shares a single count between boot and a separate page bundle, even if a visitor wins the race", async () => {
		vi.stubEnv("MAKY_LIVE_MARKETS", "sk");
		try {
			vi.resetModules();
			const page = await import("./catalog");
			expect(page.stockedBrandSlugs).not.toBe(stockedBrandSlugs);
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("thule") as never);
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(7) as never);

			const boot = createBrandWarmup(0)(liveMarkets());
			expect([...(await page.stockedBrandSlugs(SK))]).toEqual(["thule"]);
			await boot;
			expect([...(await page.stockedBrandSlugs(SK))]).toEqual(["thule"]);
			expect(executePublicGraphQL).toHaveBeenCalledTimes(2);

			__forgetBrandMakers();
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(makers("yakima") as never);
			vi.mocked(executePublicGraphQL).mockResolvedValueOnce(counts(1) as never);
			await page.stockedBrandSlugs(SK);
			await createBrandWarmup(0)(liveMarkets());
			expect([...(await stockedBrandSlugs(SK))]).toEqual(["yakima"]);
			expect(executePublicGraphQL).toHaveBeenCalledTimes(4);
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("reads the public dictionary once per boot, retaining separate counts per market", async () => {
		const markets = Object.keys(CHANNEL_MAP);
		const channels = markets.map((m) => CHANNEL_MAP[m]!.saleorSlug);
		const seen: string[] = [];
		vi.mocked(executePublicGraphQL).mockImplementation((async (
			doc: unknown,
			options: { variables: { channel: string } },
		) => {
			if (!String(doc).includes("BrandCounts")) return makers("thule");
			const { channel } = options.variables;
			seen.push(channel);
			return counts(channel === SK ? 2 : 0);
		}) as never);
		const warm = createBrandWarmup(0);
		await warm(markets.slice(0, 1));
		await warm(markets.slice(1));
		expect(seen).toEqual(channels);
		expect([...(await stockedBrandSlugs(SK))]).toEqual(["thule"]);
		expect([...(await stockedBrandSlugs("de-eur"))]).toEqual([]);
		await createBrandWarmup(0)(markets);
		expect(executePublicGraphQL).toHaveBeenCalledTimes(1 + markets.length);
		__forgetBrandMakers();
		await createBrandWarmup(0)(["sk"]);
		expect(executePublicGraphQL).toHaveBeenCalledTimes(3 + markets.length);
	});

	it("ends the batch on incomplete counts without publishing a missing maker as zero", async () => {
		vi.mocked(executePublicGraphQL)
			.mockResolvedValueOnce(makers("thule", "yakima") as never)
			.mockResolvedValueOnce(counts(2) as never);
		const warm = createBrandWarmup(0);
		await warm(["sk"]);
		// Within the minute the market is left alone, and so are those behind it.
		await warm(["de"]);
		await expect(stockedBrandSlugs(SK)).rejects.toThrow("incomplete maker counts");
		expect(executePublicGraphQL).toHaveBeenCalledTimes(2);
	});

	it("comes back to the markets a batch did not get to, and asks for the makers again if that had failed", async () => {
		vi.useFakeTimers();
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			let saleorDown = true;
			const counted: string[] = [];
			vi.mocked(executePublicGraphQL).mockImplementation((async (
				document: unknown,
				options: { variables: { channel: string } },
			) => {
				if (saleorDown) return down;
				if (!String(document).includes("BrandCounts")) return makers("thule");
				counted.push(options.variables.channel);
				return counts(1);
			}) as never);
			// A visitor was first, and his read failed: the boot pass finds the market left alone.
			await expect(stockedBrandSlugs(SK)).rejects.toThrow();
			const warm = createBrandWarmup(0);
			await warm(["sk"]);
			expect(executePublicGraphQL).toHaveBeenCalledTimes(1);
			expect(log).toHaveBeenLastCalledWith(expect.stringContaining("0 of 1 maker lists"));
			expect(log).toHaveBeenLastCalledWith(expect.stringContaining("stopped at sk-eur: [Brands] makers"));

			await vi.advanceTimersByTimeAsync(61_000);
			await warm(["de", "at"]);
			expect(executePublicGraphQL).toHaveBeenCalledTimes(2);

			saleorDown = false;
			// With no market of its own it waits until those that failed may be asked again.
			const last = warm([]);
			await vi.advanceTimersByTimeAsync(59_000);
			expect(executePublicGraphQL).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(2_000);
			await last;
			expect(counted).toEqual([SK, "de-eur", "at-eur"]);
			expect(log).toHaveBeenLastCalledWith(expect.stringMatching(/3 of 3 maker lists built in \d+ s$/));

			const lines = log.mock.calls.length;
			await warm([]);
			expect(log).toHaveBeenCalledTimes(lines);
		} finally {
			log.mockRestore();
			vi.useRealTimers();
		}
	});

	it("does not mistake an unavailable manufacturer dictionary for an empty one", async () => {
		vi.mocked(executePublicGraphQL).mockResolvedValueOnce({ ok: true, data: { attribute: null } } as never);
		await expect(stockedBrandSlugs(SK)).rejects.toThrow("missing manufacturer choices");
	});

	it("warm-up asks one market at a time and never rejects", async () => {
		let running = 0;
		let overlap = 0;
		vi.mocked(executePublicGraphQL).mockImplementation((async (document: unknown) => {
			running += 1;
			overlap = Math.max(overlap, running);
			await new Promise((resolve) => setTimeout(resolve, 1));
			running -= 1;
			return String(document).includes("BrandCounts") ? counts(1) : makers("thule");
		}) as never);

		await expect(createBrandWarmup(0)(liveMarkets())).resolves.toBeUndefined();
		expect(overlap).toBe(1);

		vi.mocked(executePublicGraphQL).mockResolvedValue(down as never);
		__forgetBrandMakers();
		await expect(createBrandWarmup(0)(liveMarkets())).resolves.toBeUndefined();
	});

	it("warm-up stops at the first market Saleor cannot count, instead of asking the rest", async () => {
		vi.mocked(executePublicGraphQL).mockImplementation((async (document: unknown) =>
			String(document).includes("BrandCounts") ? down : makers("thule")) as never);

		await createBrandWarmup(0)(liveMarkets());

		// One market's list and its failed count: two requests, not two per live market.
		expect(executePublicGraphQL).toHaveBeenCalledTimes(2);
	});
});
