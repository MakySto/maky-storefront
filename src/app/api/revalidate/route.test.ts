import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";

const { revalidatePath, revalidateTag, verifySecret, verifyWebhookSignature, extractBearerToken } =
	vi.hoisted(() => ({
		revalidatePath: vi.fn(),
		revalidateTag: vi.fn(),
		verifySecret: vi.fn(),
		verifyWebhookSignature: vi.fn(),
		extractBearerToken: vi.fn(),
	}));

const { afterCallbacks } = vi.hoisted(() => ({ afterCallbacks: [] as Array<() => Promise<void>> }));

vi.mock("next/cache", () => ({ revalidatePath, revalidateTag }));
// `after` needs a live request; here it only records what the route asked to run behind the response.
vi.mock("next/server", async (importOriginal) => ({
	...(await importOriginal<typeof import("next/server")>()),
	after: (callback: () => Promise<void>) => {
		afterCallbacks.push(callback);
	},
}));
vi.mock("@/lib/api-auth", () => ({ verifySecret, verifyWebhookSignature, extractBearerToken }));

import { NextRequest } from "next/server";
import { GET, POST } from "./route";
import { isCategorySlug } from "@/config/categories";
import { liveCategoriesStats, resetLiveCategoriesForTests } from "@/lib/live-categories";
import { installFakeSaleor } from "@/lib/live-categories.testkit";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { REVALIDATE_WINDOW_MS, __resetRevalidateThrottle } from "@/lib/revalidate-throttle";
import { BATCH_WINDOW_MS, __resetRevalidateLoad } from "@/lib/revalidate-load";
import { __resetSaleorJwks } from "@/lib/saleor/webhook-jws";
import { STATS_WINDOW_MS, __resetRevalidateStats, flushStats } from "@/lib/revalidate-stats";
import { makeSaleorSigner } from "@/lib/saleor/webhook-jws.testkit";
import { __forgetAllKept, createKeptRead } from "@/lib/cache/kept-read";
import {
	__forgetShelves,
	fillShelves,
	isShelfKept,
	noteHomepageVisit,
	startShelfKeeper,
	type ShelfAnswer,
} from "@/lib/homepage/shelf-store";
import {
	MIN_REFRESH_AFTER_EVENT_MS,
	readSnapshot,
	resetSitemapSnapshotsForTests,
} from "@/lib/seo/sitemap-snapshot";

const ALL_CHANNELS = Object.values(CHANNEL_MAP).map((c) => c.saleorSlug);

const post = (body: unknown) =>
	POST(
		new Request("https://maky.store/api/revalidate", {
			method: "POST",
			body: JSON.stringify(body),
		}) as never,
	);

const taggedWith = (fragment: string) =>
	revalidateTag.mock.calls.filter((call) => String(call[0]).includes(fragment));

beforeEach(() => {
	vi.clearAllMocks();
	afterCallbacks.length = 0;
	__resetRevalidateThrottle();
	__resetRevalidateLoad();
	__resetSaleorJwks();
	__resetRevalidateStats();
	verifyWebhookSignature.mockReturnValue(true);
	verifySecret.mockReturnValue(true);
	extractBearerToken.mockReturnValue(null);
	// A category event reloads the live category list from Saleor. With no endpoint that is a no-op,
	// so no test here reaches for a real Saleor because the shell it runs in happens to have one
	// set; the live list tests below install a fake one.
	vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", "");
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	resetLiveCategoriesForTests();
	resetSitemapSnapshotsForTests();
});

describe("Saleor revalidation webhook", () => {
	it("refuses an unsigned, unauthenticated call", async () => {
		verifyWebhookSignature.mockReturnValue(false);
		verifySecret.mockReturnValue(false);

		expect((await post({ product: { slug: "x" } })).status).toBe(401);
		expect(revalidateTag).not.toHaveBeenCalled();
	});

	it("purges EVERY channel when the event names none", async () => {
		// Cache keys are `product:{channel}:{locale}:{slug}` and a Saleor product
		// payload carries no channel, so falling back to the default purged one
		// market out of twelve and left eleven serving the old entry.
		await post({ product: { slug: "n60012" } });

		const channels = taggedWith("product:").map((call) => String(call[0]).split(":")[1]);
		expect(new Set(channels)).toEqual(new Set(ALL_CHANNELS));
		expect(ALL_CHANNELS).toHaveLength(12);
	});

	it("purges only the named channel when the event is channel-specific", async () => {
		await post({ product: { slug: "n60012", channel: { slug: "sk-eur" } } });

		const channels = taggedWith("product:").map((call) => String(call[0]).split(":")[1]);
		expect(new Set(channels)).toEqual(new Set(["sk-eur"]));
	});

	it("expires immediately instead of serving stale while it revalidates", async () => {
		await post({ product: { slug: "n60012", channel: { slug: "sk-eur" } } });

		expect(revalidateTag).toHaveBeenCalledWith(expect.stringContaining("product:"), { expire: 0 });
	});

	it("purges the OLD slug as well as the new one after a rename", async () => {
		// Only the new slug was ever purged, so the old URL kept serving the live
		// product — indexable, competing with the URL that replaced it.
		await post({ product: { slug: "novy", previousSlug: "stary", channel: { slug: "sk-eur" } } });

		expect(taggedWith("product:sk-eur:sk-SK:stary")).toHaveLength(1);
		expect(taggedWith("product:sk-eur:sk-SK:novy")).toHaveLength(1);
	});

	it("acts on a TRANSLATION_UPDATED event instead of shrugging", async () => {
		await post({ translation: { product: { slug: "n60012" } } });

		expect(taggedWith("product:").length).toBeGreaterThan(0);
	});

	it("acts on a media event that names its product", async () => {
		await post({ productMedia: { product: { slug: "n60012" } } });

		expect(taggedWith("product:").length).toBeGreaterThan(0);
	});

	it("refreshes the sitemap, because publishing changes which URLs exist", async () => {
		await post({ product: { slug: "n60012", channel: { slug: "sk-eur" } } });

		expect(revalidatePath).toHaveBeenCalledWith("/sitemap.xml");
	});

	it("refreshes the market homepage, which renders listing modules", async () => {
		await post({ product: { slug: "n60012", channel: { slug: "sk-eur" } } });

		expect(revalidatePath).toHaveBeenCalledWith("/sk-eur");
	});

	it("refreshes the category listing when a category is renamed", async () => {
		await post({ category: { slug: "stresne-nosice" } });

		expect(taggedWith("category:").length).toBe(ALL_CHANNELS.length);
	});
});

describe("the CFM revalidation contract (COMMERCE-2)", () => {
	// CFM sends `channel` as an object and M's own report showed it as a string; both are
	// valid and neither is a reason for a new endpoint. What IS the contract is the answer:
	// 200, `success: true`, and the product tag for that channel and market locale.
	const CASES = [
		{ channel: "at-eur", locale: "de-AT" },
		{ channel: "de-eur", locale: "de-DE" },
		{ channel: "us-usd", locale: "en-US" },
		{ channel: "ca-cad", locale: "en-CA" },
	] as const;

	for (const { channel, locale } of CASES) {
		it(`answers the exact CFM body for ${channel} with the ${locale} product tag`, async () => {
			const response = await post({ product: { slug: "n60012", channel: { slug: channel } } });
			const body = (await response.json()) as { success?: boolean; tags?: string[] };

			expect(response.status).toBe(200);
			expect(body.success).toBe(true);
			expect(body.tags).toContain(`product:${channel}:${locale}:n60012`);
			// Only that channel: AT never purges DE, although both read German.
			expect(new Set(taggedWith("product:").map((call) => String(call[0]).split(":")[1]))).toEqual(
				new Set([channel]),
			);
		});
	}

	it("takes the channel as a plain string as well", async () => {
		const response = await post({ product: { slug: "n60012", channel: "at-eur" } });
		const body = (await response.json()) as { tags?: string[] };

		expect(response.status).toBe(200);
		expect(body.tags).toContain("product:at-eur:de-AT:n60012");
	});

	it("purges the vehicle-page offers of that channel, which no other tag reaches", async () => {
		const response = await post({ product: { slug: "n60012", channel: { slug: "at-eur" } } });
		const body = (await response.json()) as { tags?: string[] };

		expect(revalidateTag).toHaveBeenCalledWith("fitment-offers:at-eur:de-AT", { expire: 0 });
		expect(body.tags).toContain("fitment-offers:at-eur:de-AT");
		expect(taggedWith("fitment-offers:")).toHaveLength(1);
	});

	it("purges the offers too when a category translation changes", async () => {
		await post({ category: { slug: "stresne-nosice" }, channel: { slug: "cz-czk" } });

		expect(revalidateTag).toHaveBeenCalledWith("fitment-offers:cz-czk:cs-CZ", { expire: 0 });
	});

	it("purges the category the event names, in the same channel", async () => {
		const response = await post({
			product: { slug: "n60012", channel: { slug: "at-eur" }, category: { slug: "stresne-nosice" } },
		});
		const body = (await response.json()) as { tags?: string[] };

		expect(body.tags).toContain("category:at-eur:de-AT:stresne-nosice");
	});

	for (const bogus of ["xx", "at", "sk", "AT-EUR", "at-eur "]) {
		it(`refuses channel ${JSON.stringify(bogus)} with 400 and purges nothing`, async () => {
			// `getLocaleFromChannel` answers an unknown slug with sk-SK, so this used to come
			// back 200 + success with a tag no page reads.
			const response = await post({ product: { slug: "n60012", channel: { slug: bogus } } });

			expect(response.status).toBe(400);
			expect(revalidateTag).not.toHaveBeenCalled();
			expect(revalidatePath).not.toHaveBeenCalled();
		});
	}
});

describe("GET resource revalidation", () => {
	const get = (query: string) => GET(new NextRequest(`https://maky.store/api/revalidate?${query}`) as never);

	it("purges one product in one channel", async () => {
		const response = await get("resource=product&channel=at-eur&locale=de-AT&slug=n60012");
		const body = (await response.json()) as { success?: boolean; tags?: string[] };

		expect(response.status).toBe(200);
		expect(body.success).toBe(true);
		expect(body.tags).toEqual(["product:at-eur:de-AT:n60012"]);
	});

	it("refuses an unknown channel even when the locale is the default one", async () => {
		const response = await get("resource=product&channel=xx&locale=sk-SK&slug=n60012");

		expect(response.status).toBe(400);
		expect(revalidateTag).not.toHaveBeenCalled();
	});

	it("refuses a locale that does not belong to the channel", async () => {
		const response = await get("resource=product&channel=at-eur&locale=de-DE&slug=n60012");

		expect(response.status).toBe(400);
		expect(revalidateTag).not.toHaveBeenCalled();
	});
});

describe("category events and the localized roots (COMMERCE-2 M1)", () => {
	it("purges the base-slug cache entry and the localized page path, whichever spelling CFM sends", async () => {
		for (const slug of ["stresne-nosice", "stresni-nosice"]) {
			vi.clearAllMocks();
			// The second spelling is a new event of the same market: past the throttle window.
			__resetRevalidateThrottle();
			verifyWebhookSignature.mockReturnValue(true);
			const response = await post({
				product: { slug: "n60012", channel: { slug: "cz-czk" }, category: { slug } },
			});
			const body = (await response.json()) as { tags?: string[]; paths?: string[] };

			expect(body.tags, slug).toContain("category:cz-czk:cs-CZ:stresne-nosice");
			expect(body.tags, slug).not.toContain("category:cz-czk:cs-CZ:stresni-nosice");
			expect(body.paths, slug).toContain("/cz-czk/categories/stresni-nosice");
			expect(body.paths, slug).toContain("/cz-czk/categories/stresne-nosice");
		}
	});

	it("leaves the Slovak category exactly as before", async () => {
		const response = await post({
			product: { slug: "n60012", channel: { slug: "sk-eur" }, category: { slug: "stresne-nosice" } },
		});
		const body = (await response.json()) as { tags?: string[]; paths?: string[] };

		expect(body.tags).toContain("category:sk-eur:sk-SK:stresne-nosice");
		expect(body.paths?.filter((path) => path.includes("/categories/"))).toEqual([
			"/sk-eur/categories/stresne-nosice",
		]);
	});
});

/**
 * Owner, 2026-10-06: a category created in Saleor gets its root URL with no edit and no deploy.
 * A category event is the one signal that says "the list has changed", so it reloads the live list
 * (`lib/live-categories.ts`) — and does it BEFORE it expires anything, because a render that
 * re-fills an expired cache entry in between would bake a `/categories/…` link into it.
 */
describe("a category event and the live category list", () => {
	const NEW = "a-category-created-today";

	it("learns the new category before the first cache entry is expired, and answers exactly as before", async () => {
		const { world } = installFakeSaleor();
		world.categories.push(NEW);
		const knownWhenFirstExpired: boolean[] = [];
		revalidateTag.mockImplementation(() => {
			knownWhenFirstExpired.push(isCategorySlug(NEW));
		});

		const response = await post({ category: { slug: NEW }, channel: "sk-eur" });

		expect(response.status).toBe(200);
		expect(knownWhenFirstExpired.length).toBeGreaterThan(0);
		expect(knownWhenFirstExpired.every(Boolean)).toBe(true);
		expect(isCategorySlug(NEW)).toBe(true);
		// The body is a contract CFM checks field for field: nothing was added to it.
		expect(Object.keys((await response.json()) as object).sort()).toEqual(["paths", "success", "tags"]);
	});

	it("is not held up by a Saleor that is down: the event is still answered, the floor still stands", async () => {
		installFakeSaleor({ down: true });
		vi.spyOn(console, "log").mockImplementation(() => {});

		const response = await post({ category: { slug: "stresne-nosice" }, channel: "sk-eur" });

		expect(response.status).toBe(200);
		expect(taggedWith("category:sk-eur").length).toBeGreaterThan(0);
		expect(liveCategoriesStats().loaded).toBe(false);
		expect(isCategorySlug("stresne-nosice")).toBe(true);
	});

	it("waits 0.7 seconds for a Saleor that does not answer, and not a moment longer (Saleor holds a worker meanwhile)", async () => {
		vi.useFakeTimers();
		vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
		vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", "https://saleor.test/graphql/");

		const answered = post({ category: { slug: NEW }, channel: "sk-eur" });
		await vi.advanceTimersByTimeAsync(600);
		expect(revalidateTag, "still waiting for the live list").not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(200);
		expect((await answered).status).toBe(200);
		expect(revalidateTag).toHaveBeenCalled();
	});

	it("asks nothing of Saleor for an event that cannot announce a category", async () => {
		const { fetchMock } = installFakeSaleor();

		await post({ product: { slug: "n60012", channel: { slug: "sk-eur" } } });
		await post({ collection: { slug: "summer" }, channel: "sk-eur" });

		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("does not reload anything for a call it refuses", async () => {
		const { fetchMock } = installFakeSaleor();

		expect((await post({ category: { slug: NEW }, channel: "not-a-channel" })).status).toBe(400);
		verifyWebhookSignature.mockReturnValue(false);
		verifySecret.mockReturnValue(false);
		expect((await post({ category: { slug: NEW }, channel: "sk-eur" })).status).toBe(401);

		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("sitemap shards (COMMERCE-2 M5)", () => {
	it("expires only the event's channel's sitemap data, and keeps the index path", async () => {
		const response = await post({ product: { slug: "n60012", channel: { slug: "at-eur" } } });
		const body = (await response.json()) as { tags?: string[]; paths?: string[] };

		expect(revalidateTag).toHaveBeenCalledWith("sitemap:at-eur", { expire: 0 });
		expect(body.tags).toContain("sitemap:at-eur");
		expect(taggedWith("sitemap:")).toHaveLength(1);
		expect(body.paths).toContain("/sitemap.xml");
	});

	it("expires every channel's sitemap data when the event names no channel", async () => {
		await post({ product: { slug: "n60012" } });

		expect(new Set(taggedWith("sitemap:").map((call) => String(call[0])))).toEqual(
			new Set(ALL_CHANNELS.map((channel) => `sitemap:${channel}`)),
		);
	});
});

describe("the product lists the sitemap shards keep in the process", () => {
	it("marks only the event's channel's list due, so the next shard request rebuilds it in the background", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-10-30T12:00:00Z"));
		const builds = { at: vi.fn(async () => "at"), cz: vi.fn(async () => "cz") };
		await readSnapshot("at-eur\u0000x", "at-eur", builds.at);
		await readSnapshot("cz-czk\u0000x", "cz-czk", builds.cz);

		await post({ product: { slug: "n60012", channel: { slug: "at-eur" } } });
		vi.setSystemTime(Date.now() + MIN_REFRESH_AFTER_EVENT_MS + 1);
		await readSnapshot("at-eur\u0000x", "at-eur", builds.at);
		await readSnapshot("cz-czk\u0000x", "cz-czk", builds.cz);
		await new Promise<void>((resolve) => setImmediate(resolve));

		expect(builds.at).toHaveBeenCalledTimes(2);
		expect(builds.cz).toHaveBeenCalledTimes(1);
	});
});

describe("the exact answer CFM checks (HANDOFF-20260916-M-integration-candidate §4)", () => {
	it("returns these paths and tags, in this order, for the AT product event with a category", async () => {
		const response = await post({
			product: { slug: "n60012", channel: { slug: "at-eur" }, category: { slug: "stresne-nosice" } },
		});

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			paths: [
				"/at-eur/n60012",
				"/at-eur/products",
				"/at-eur/categories/stresne-nosice",
				"/at-eur/categories/dachtraeger",
				"/at-eur",
				"/sitemap.xml",
			],
			tags: [
				"product:at-eur:de-AT:n60012",
				"category:at-eur:de-AT:stresne-nosice",
				"fitment-offers:at-eur:de-AT",
				"product-miss:at-eur:de-AT",
				"sitemap:at-eur",
			],
			success: true,
		});
	});
});

describe("a product that exists only under its translated slug (exact-locale v2)", () => {
	it("expires every cached miss in the foreign channel the product event names", async () => {
		// `/at/<de-at-slug>` visited before the DE_AT row existed is cached as not-found under
		// that slug — which CFM's event, naming the base slug, can never name.
		await post({ product: { slug: "n60012", channel: { slug: "at-eur" } } });

		expect(revalidateTag).toHaveBeenCalledWith("product-miss:at-eur:de-AT", { expire: 0 });
	});

	it("does the same for a category event — a product waiting on its category's translation was a miss", async () => {
		await post({ category: { slug: "stresne-nosice" }, channel: "ca-cad" });

		expect(revalidateTag).toHaveBeenCalledWith("product-miss:ca-cad:en-CA", { expire: 0 });
	});

	it("and for an event it cannot name, such as an attribute-value translation", async () => {
		await post({ translation: { attributeValue: { name: "75" } } });

		expect(revalidateTag).toHaveBeenCalledWith("product-miss:de-eur:de-DE", { expire: 0 });
	});

	it("purges the eleven foreign channels when the event names none, and never touches Slovakia", async () => {
		await post({ product: { slug: "n60012" } });

		const channels = taggedWith("product-miss:").map((call) => String(call[0]).split(":")[1]);
		expect(new Set(channels)).toEqual(new Set(ALL_CHANNELS.filter((channel) => channel !== "sk-eur")));
		expect(taggedWith("product-miss:sk-eur")).toHaveLength(0);
	});

	it("leaves the Slovak answer exactly as it was", async () => {
		const response = await post({ product: { slug: "n60012", channel: { slug: "sk-eur" } } });

		expect(((await response.json()) as { tags: string[] }).tags).toEqual([
			"product:sk-eur:sk-SK:n60012",
			"fitment-offers:sk-eur:sk-SK",
			"sitemap:sk-eur",
		]);
	});
});

describe("what the process keeps under the category entries (kept reads)", () => {
	// The same name and key shape as `@/lib/listing/category-outcome`, so what the webhook reaches is what the page reads.
	const KEY = "at-eur\u0000de-AT\u0000stresne-nosice";
	const seed = async () => {
		let answer = "old";
		const kept = createKeptRead<string, string>({
			name: "category",
			freshMs: 300_000,
			pauseMs: 10_000,
			loadDeadlineMs: 5_000,
			load: async () => answer,
		});
		await kept.read(KEY, "arg", 1_000);
		answer = "new";
		return kept;
	};

	beforeEach(() => __forgetAllKept());
	afterEach(() => __forgetAllKept());

	it("a category event drops them, so the next visit reads the new answer", async () => {
		const kept = await seed();
		await post({ category: { slug: "stresne-nosice" }, channel: { slug: "at-eur" } });
		await expect(kept.read(KEY, "arg", 1_000)).resolves.toBe("new");
	});

	it("a product event leaves the old answer for one more visit and reads a new one behind it", async () => {
		const kept = await seed();
		await post({
			product: { slug: "n60012", channel: { slug: "at-eur" }, category: { slug: "stresne-nosice" } },
		});
		await expect(kept.read(KEY, "arg", 1_000)).resolves.toBe("old");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await expect(kept.read(KEY, "arg", 1_000)).resolves.toBe("new");
	});

	it("the manual purge of a category drops them as well, and so does a full purge", async () => {
		const kept = await seed();
		await GET(
			new NextRequest(
				"https://maky.store/api/revalidate?resource=category&channel=at-eur&locale=de-AT&slug=stresne-nosice",
			) as never,
		);
		await expect(kept.read(KEY, "arg", 1_000)).resolves.toBe("new");

		const again = await seed();
		await GET(new NextRequest("https://maky.store/api/revalidate?all=1") as never);
		await expect(again.read(KEY, "arg", 1_000)).resolves.toBe("new");
	});
});

describe("the homepage's products, kept in the process (`@/lib/homepage/shelf-store`)", () => {
	const SHELVES = ["stresne-boxy", "nosice-bicyklov", "autochladnicky"];
	const answer = (slug: string): { ok: true; value: ShelfAnswer } => ({
		ok: true,
		value: {
			products: [],
			candidates: new Set([`${slug}-1`]),
			ids: new Set([`id-${slug}-1`]),
			categories: new Set([slug]),
		},
	});
	const read = vi.fn(async (_channel: string, slug: string) => answer(slug));
	/** The shelves that a visitor would have to wait for, as `market/shelf`. */
	const expired = () =>
		["sk-eur", "at-eur"].flatMap((channel) =>
			SHELVES.filter((slug) => !isShelfKept(channel, slug)).map((slug) => `${channel}/${slug}`),
		);
	const productIn = (category: Record<string, unknown> | null, channel?: string, slug = "x") => ({
		product: { slug, category, ...(channel ? { channel: { slug: channel } } : {}) },
	});

	beforeEach(async () => {
		__forgetShelves();
		for (const channel of ["sk-eur", "at-eur"]) await fillShelves(channel, SHELVES, read);
		read.mockClear();
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "warn").mockImplementation(() => {});
	});
	afterEach(() => __forgetShelves());

	it("a product event expires the shelf of its category in the market it names, and no other", async () => {
		await post(productIn({ slug: "stresne-boxy" }, "at-eur"));
		expect(expired()).toEqual(["at-eur/stresne-boxy"]);
	});

	it("finds the shelf by the category above, and by the category's own slug in the market's language", async () => {
		await post(productIn({ slug: "nosice-na-tazne", parent: { slug: "nosice-bicyklov" } }, "at-eur"));
		expect(expired()).toEqual(["at-eur/nosice-bicyklov"]);
		await post(productIn({ slug: "kuehlboxen-fuers-auto" }, "at-eur"));
		expect(expired()).toEqual(["at-eur/nosice-bicyklov", "at-eur/autochladnicky"]);
	});

	it("expires it in every market when the event names none", async () => {
		await post(productIn({ slug: "autochladnicky" }));
		expect(expired()).toEqual(["sk-eur/autochladnicky", "at-eur/autochladnicky"]);
	});

	it("leaves every shelf alone for a roof-rack set, most of the catalogue", async () => {
		await post(productIn({ slug: "thule-nosice", parent: { slug: "stresne-nosice" } }));
		await post(productIn({ slug: "stresne-nosice" }));
		expect(expired()).toEqual([]);
	});

	it("finds the shelf a product was moved from by its id, where its address has changed as well", async () => {
		const { product } = productIn({ slug: "autochladnicky" }, undefined, "renamed");
		await post({ __typename: "ProductUpdated", product: { ...product, id: "id-stresne-boxy-1" } });
		expect(expired()).toEqual([
			"sk-eur/stresne-boxy",
			"sk-eur/autochladnicky",
			"at-eur/stresne-boxy",
			"at-eur/autochladnicky",
		]);
	});

	it("expires only the shelf that holds a translated product, and none for any other translation", async () => {
		const translated = (slug: string) => ({
			__typename: "TranslationUpdated",
			translation: { __typename: "ProductTranslation", translatableContent: { slug } },
		});
		await post(translated("some-roof-rack"));
		expect(expired()).toEqual([]);
		await post(translated("nosice-bicyklov-1"));
		expect(expired()).toEqual(["sk-eur/nosice-bicyklov", "at-eur/nosice-bicyklov"]);
	});

	it("expires all of the market's shelves for a product it cannot place, and for a category", async () => {
		await post(productIn(null, "at-eur"));
		expect(expired()).toEqual(SHELVES.map((slug) => `at-eur/${slug}`));
		await post({ category: { slug: "stresne-nosice" }, channel: { slug: "sk-eur" } });
		expect(expired()).toHaveLength(6);
	});

	it("does not let a second product of the same moment hide the first one's shelf", async () => {
		vi.useFakeTimers({ now: Date.now() });
		await post(productIn({ slug: "stresne-boxy" }, "at-eur", "a"));
		await post(productIn({ slug: "autochladnicky" }, "at-eur", "b"));
		await post(productIn({ slug: "nosice-bicyklov" }, "at-eur", "c"));
		expect(expired()).toEqual(SHELVES.map((slug) => `at-eur/${slug}`));

		// Within the window: held for its end, and it still knows both shelves.
		await fillShelves("at-eur", SHELVES, read);
		const before = afterCallbacks.length;
		await post(productIn({ slug: "stresne-boxy" }, "at-eur", "d"));
		await post(productIn({ slug: "autochladnicky" }, "at-eur", "e"));
		expect(expired()).toEqual([]);
		const flushes = afterCallbacks.slice(before).map((callback) => callback());
		await vi.advanceTimersByTimeAsync(REVALIDATE_WINDOW_MS + 100);
		await Promise.all(flushes);
		expect(expired()).toEqual(["at-eur/stresne-boxy", "at-eur/autochladnicky"]);
	});

	it("asks Saleor once per window and shelf, however many events arrive, and only where somebody was", async () => {
		vi.useFakeTimers({ now: Date.now() });
		noteHomepageVisit("at-eur", SHELVES);
		const stop = startShelfKeeper(read);
		try {
			for (let n = 0; n < 60; n++) await post(productIn({ slug: "stresne-boxy" }, undefined, `n${n}`));
			const flushes = afterCallbacks.map((callback) => callback());
			await vi.advanceTimersByTimeAsync(REVALIDATE_WINDOW_MS + 100);
			await Promise.all(flushes);
			await vi.advanceTimersByTimeAsync(0);
			expect(read.mock.calls).toEqual([
				["at-eur", "stresne-boxy"],
				["at-eur", "stresne-boxy"],
			]);
			expect(expired()).toEqual(["sk-eur/stresne-boxy"]);
		} finally {
			stop();
		}
	});

	it("says nothing about them in the answer CFM checks", async () => {
		const response = await post(productIn({ slug: "stresne-boxy" }, "at-eur"));
		expect(JSON.stringify(await response.json())).not.toContain("shelf");
	});

	it("a menu, a collection and an attribute event leave them alone", async () => {
		await post({ collection: { slug: "thule" }, channel: { slug: "at-eur" } });
		expect(expired()).toEqual([]);
	});

	it("the purges by hand of everything, of a homepage and of a market's catalogue tag reach them", async () => {
		const get = (query: string) =>
			GET(new NextRequest(`https://maky.store/api/revalidate?${query}`) as never);
		await get("path=/at-eur");
		expect(expired()).toEqual(SHELVES.map((slug) => `at-eur/${slug}`));
		await get("tag=sitemap:sk-eur");
		expect(expired()).toHaveLength(6);
		for (const channel of ["sk-eur", "at-eur"]) await fillShelves(channel, SHELVES, read);
		await get("path=/at-eur/products");
		expect(expired()).toEqual([]);
		await get("all=1");
		expect(expired()).toHaveLength(6);
	});
});

describe("a burst of product events (throttle, `@/lib/revalidate-throttle`)", () => {
	const productEvent = (n: number) => ({
		product: { slug: `n${n}`, channel: { slug: "at-eur" }, category: { slug: "stresne-nosice" } },
	});
	const countOf = (fragment: string) => taggedWith(fragment).length;
	const pathCount = (path: string) => revalidatePath.mock.calls.filter((call) => call[0] === path).length;

	it("expires each product at once but the market-wide entries once for 500 events", async () => {
		vi.useFakeTimers();
		for (let n = 0; n < 500; n++) await post(productEvent(n));

		// One record each: not coalesced.
		expect(countOf("product:at-eur:de-AT:n")).toBe(500);
		// Everything that is the market's or the category's: the leading event only.
		expect(countOf("category:at-eur:de-AT:stresne-nosice")).toBe(1);
		expect(countOf("fitment-offers:at-eur")).toBe(1);
		expect(countOf("product-miss:at-eur")).toBe(1);
		expect(countOf("sitemap:at-eur")).toBe(1);
		expect(pathCount("/at-eur")).toBe(1);
		expect(pathCount("/at-eur/products")).toBe(1);
		// One flush per unit of work, not one per event: the list, the category and the rest of the market.
		expect(afterCallbacks).toHaveLength(3);
	});

	it("runs what the window held once, at its end", async () => {
		vi.useFakeTimers();
		for (let n = 0; n < 50; n++) await post(productEvent(n));
		expect(countOf("fitment-offers:at-eur")).toBe(1);

		const flushes = afterCallbacks.map((callback) => callback());
		await vi.advanceTimersByTimeAsync(REVALIDATE_WINDOW_MS + 100);
		await Promise.all(flushes);

		expect(countOf("category:at-eur:de-AT:stresne-nosice")).toBe(2);
		expect(countOf("fitment-offers:at-eur")).toBe(2);
		expect(countOf("sitemap:at-eur")).toBe(2);
		expect(pathCount("/at-eur")).toBe(2);
		expect(pathCount("/at-eur/products")).toBe(2);
	});

	it("holds the market-wide entries for five minutes while a batch lasts, and the product page still goes at once", async () => {
		vi.useFakeTimers();
		// 150 events in a few seconds: past 100 a minute, so every window from there on is the batch's.
		for (let n = 0; n < 150; n++) await post(productEvent(n));
		expect(countOf("product:at-eur:de-AT:n149")).toBe(1);
		expect(countOf("fitment-offers:at-eur")).toBe(1);

		// The first window ran at the start of the burst: past its 30 s the next event would run again,
		// as a quiet market would; in a batch it must wait for the five minutes.
		vi.setSystemTime(Date.now() + REVALIDATE_WINDOW_MS + 1_000);
		for (let n = 150; n < 200; n++) await post(productEvent(n));
		expect(countOf("product:at-eur:de-AT:n199")).toBe(1);
		expect(countOf("fitment-offers:at-eur")).toBe(1);
		expect(countOf("category:at-eur:de-AT:stresne-nosice")).toBe(1);
		expect(pathCount("/at-eur")).toBe(1);

		// The flush asked for at the end of the window comes once the batch window is over, not before.
		vi.setSystemTime(Date.now() + BATCH_WINDOW_MS);
		await post(productEvent(200));
		expect(countOf("fitment-offers:at-eur")).toBe(2);
	});

	it("keeps the 30 s window when only a few events arrive", async () => {
		vi.useFakeTimers();
		for (let n = 0; n < 20; n++) await post(productEvent(n));
		vi.setSystemTime(Date.now() + REVALIDATE_WINDOW_MS + 1);
		await post(productEvent(21));
		expect(countOf("fitment-offers:at-eur")).toBe(2);
	});

	it("does not let refused requests make a batch", async () => {
		vi.useFakeTimers();
		vi.spyOn(console, "warn").mockImplementation(() => {});
		verifyWebhookSignature.mockReturnValue(false);
		verifySecret.mockReturnValue(false);
		for (let n = 0; n < 300; n++) await post(productEvent(n));
		verifyWebhookSignature.mockReturnValue(true);
		verifySecret.mockReturnValue(true);

		await post(productEvent(1));
		vi.setSystemTime(Date.now() + REVALIDATE_WINDOW_MS + 1);
		await post(productEvent(2));
		expect(countOf("fitment-offers:at-eur")).toBe(2);
	});

	it("flushes nothing when nothing arrived inside the window, and the next event past it runs at once", async () => {
		vi.useFakeTimers();
		await post(productEvent(1));
		expect(afterCallbacks).toHaveLength(0);

		vi.setSystemTime(Date.now() + REVALIDATE_WINDOW_MS + 1);
		await post(productEvent(2));
		expect(countOf("fitment-offers:at-eur")).toBe(2);
		expect(afterCallbacks).toHaveLength(0);
	});

	it("keeps the markets apart: a burst in one does not hold back another", async () => {
		vi.useFakeTimers();
		for (let n = 0; n < 5; n++) await post(productEvent(n));
		await post({ product: { slug: "n1", channel: { slug: "cz-czk" } } });

		expect(countOf("fitment-offers:cz-czk")).toBe(1);
		expect(countOf("fitment-offers:at-eur")).toBe(1);
	});

	it("does not hold back an event about a category itself", async () => {
		vi.useFakeTimers();
		await post(productEvent(1));
		await post({ category: { slug: "stresne-nosice" }, channel: "at-eur" });
		await post({ category: { slug: "stresne-nosice" }, channel: "at-eur" });

		expect(countOf("category:at-eur:de-AT:stresne-nosice")).toBe(3);
	});

	it("still answers every event with its own record, and says what it deferred", async () => {
		vi.useFakeTimers();
		await post(productEvent(1));
		const logged = vi.spyOn(console, "log").mockImplementation(() => {});
		const response = await post(productEvent(2));

		expect(await response.json()).toMatchObject({ success: true, tags: ["product:at-eur:de-AT:n2"] });
		expect(logged).toHaveBeenCalledWith("[Revalidate] Success:", expect.objectContaining({ deferred: 3 }));
	});

	it("an unnamed event (an attribute translation) is throttled the same way", async () => {
		vi.useFakeTimers();
		for (let n = 0; n < 20; n++) await post({ channel: "at-eur" });

		expect(countOf("product-miss:at-eur")).toBe(1);
		expect(countOf("sitemap:at-eur")).toBe(1);
	});
});

describe("events signed by Saleor (JWS, plan 16. 11.)", () => {
	const signer = makeSaleorSigner();
	const category = { id: "Q2F0", slug: "stresne-nosice", parent: { id: "Q2F0Ng==", slug: "auto-moto" } };
	const product = {
		id: "UHJv",
		slug: "n60012",
		category,
		collections: [{ id: "Q29s", slug: "thule" }],
		channelListings: [{ channel: { slug: "at-eur" } }],
	};

	const signed = (body: unknown, header?: string) => {
		const text = JSON.stringify(body);
		return POST(
			new Request("https://maky.store/api/revalidate", {
				method: "POST",
				body: text,
				headers: { "saleor-signature": header ?? signer.signBody(text), "saleor-event": "product_updated" },
			}) as never,
		);
	};

	beforeEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Response.json(signer.jwks())),
		);
		vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", "https://api.example.test/graphql/");
		vi.spyOn(console, "log").mockImplementation(() => {});
	});

	it("verifies and logs, but expires nothing, until SALEOR_WEBHOOK_APPLY=1", async () => {
		const response = await signed({ __typename: "ProductUpdated", product });

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ success: true, applied: false });
		expect(revalidateTag).not.toHaveBeenCalled();
		expect(revalidatePath).not.toHaveBeenCalled();
		expect(console.log).toHaveBeenCalledWith(
			expect.stringContaining("NOT applied"),
			expect.objectContaining({ event: "ProductUpdated", type: "product", slug: "n60012" }),
		);
	});

	it("applies a verified product event once the switch is on: product, category, parent and collection", async () => {
		vi.stubEnv("SALEOR_WEBHOOK_APPLY", "1");
		const response = await signed({ __typename: "ProductUpdated", product });

		expect(response.status).toBe(200);
		expect(revalidateTag).toHaveBeenCalledWith("product:at-eur:de-AT:n60012", { expire: 0 });
		expect(revalidateTag).toHaveBeenCalledWith("category:at-eur:de-AT:stresne-nosice", { expire: 0 });
		expect(revalidateTag).toHaveBeenCalledWith("category:at-eur:de-AT:auto-moto", { expire: 0 });
		expect(revalidateTag).toHaveBeenCalledWith("collection:at-eur:de-AT:thule", { expire: 0 });
		// No channel in the event: every market.
		expect(new Set(taggedWith("product:").map((call) => String(call[0]).split(":")[1]))).toEqual(
			new Set(ALL_CHANNELS),
		);
	});

	it("a discounted price event reaches only the channel it names", async () => {
		vi.stubEnv("SALEOR_WEBHOOK_APPLY", "1");
		await signed({
			__typename: "ProductVariantDiscountedPriceUpdated",
			channel: { slug: "cz-czk" },
			discountedVariant: { id: "v", sku: "s", product },
		});

		expect(new Set(taggedWith("product:").map((call) => String(call[0]).split(":")[1]))).toEqual(
			new Set(["cz-czk"]),
		);
	});

	it("a menu event expires the navigation of each market and nothing of the catalogue", async () => {
		vi.stubEnv("SALEOR_WEBHOOK_APPLY", "1");
		const response = await signed({
			__typename: "MenuItemUpdated",
			menuItem: { id: "i", menu: { id: "m", slug: "navbar" } },
		});

		expect(response.status).toBe(200);
		expect(taggedWith("navigation:")).toHaveLength(ALL_CHANNELS.length);
		expect(taggedWith("footer-menu:")).toHaveLength(ALL_CHANNELS.length);
		expect(taggedWith("sitemap:")).toHaveLength(0);
		expect(revalidatePath).not.toHaveBeenCalled();
	});

	it("an attribute event expires nothing", async () => {
		vi.stubEnv("SALEOR_WEBHOOK_APPLY", "1");
		const response = await signed({
			__typename: "AttributeValueUpdated",
			attributeValue: { id: "v", slug: "thule" },
		});

		expect(response.status).toBe(200);
		expect(revalidateTag).not.toHaveBeenCalled();
		expect(revalidatePath).not.toHaveBeenCalled();
	});

	it("a category event also drops the parent's answers", async () => {
		vi.stubEnv("SALEOR_WEBHOOK_APPLY", "1");
		await signed({ __typename: "CategoryUpdated", category });

		expect(revalidateTag).toHaveBeenCalledWith("category:sk-eur:sk-SK:stresne-nosice", { expire: 0 });
		expect(revalidateTag).toHaveBeenCalledWith("category:sk-eur:sk-SK:auto-moto", { expire: 0 });
	});

	it("answers 401 to a wrong signature and never expires anything", async () => {
		vi.stubEnv("SALEOR_WEBHOOK_APPLY", "1");
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const body = { __typename: "ProductUpdated", product };
		const forged = signer.signBody(JSON.stringify({ ...body, product: { ...product, slug: "other" } }));

		expect((await signed(body, forged)).status).toBe(401);
		expect(revalidateTag).not.toHaveBeenCalled();
	});

	it("answers 503 when Saleor's key cannot be read, so Saleor repeats the delivery", async () => {
		vi.stubEnv("SALEOR_WEBHOOK_APPLY", "1");
		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("down", { status: 502 })),
		);

		expect((await signed({ __typename: "ProductUpdated", product })).status).toBe(503);
		expect(revalidateTag).not.toHaveBeenCalled();
	});

	it("still lets CFM's bearer calls through while the Saleor events are only logged", async () => {
		const response = await post({ product: { slug: "n60012", channel: { slug: "at-eur" } } });

		expect(response.status).toBe(200);
		expect(revalidateTag).toHaveBeenCalledWith("product:at-eur:de-AT:n60012", { expire: 0 });
	});

	it("counts a catalogue write instead of printing it: 500 events leave a handful of lines and one summary", async () => {
		vi.stubEnv("SALEOR_WEBHOOK_APPLY", "");
		for (let n = 0; n < 500; n++) {
			await signed({
				__typename: n % 2 ? "ProductUpdated" : "ProductVariantUpdated",
				product: { ...product, slug: `n${n}` },
			});
		}
		const printed = vi
			.mocked(console.log)
			.mock.calls.filter((call) => String(call[0]).includes("NOT applied"));
		expect(printed).toHaveLength(5);

		flushStats();
		const summary = vi
			.mocked(console.log)
			.mock.calls.map((call) => String(call[0]))
			.find((line) => line.startsWith("[revalidate-events]"));
		expect(summary).toMatch(
			/total=500 \| ProductUpdated=250 ProductVariantUpdated=250 \| logged-only=500 \| ms avg=\d+ p95=\d+ max=\d+ over1s=0$/,
		);
	});

	it("does the same once the events are applied: 5 full Success lines, the rest counted", async () => {
		vi.stubEnv("SALEOR_WEBHOOK_APPLY", "1");
		for (let n = 0; n < 40; n++)
			await signed({ __typename: "ProductUpdated", product: { ...product, slug: `n${n}` } });

		const printed = vi.mocked(console.log).mock.calls.filter((call) => call[0] === "[Revalidate] Success:");
		expect(printed).toHaveLength(5);
		flushStats();
		const summary = vi
			.mocked(console.log)
			.mock.calls.map((call) => String(call[0]))
			.find((line) => line.startsWith("[revalidate-events]"));
		expect(summary).toContain("total=40 | ProductUpdated=40 | applied=40");
	});

	it("counts refusals and an unreadable key apart, and prints only the first few of each", async () => {
		vi.stubEnv("SALEOR_WEBHOOK_APPLY", "1");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const body = { __typename: "ProductUpdated", product };
		const forged = signer.signBody(JSON.stringify({ ...body, product: { ...product, slug: "other" } }));
		for (let n = 0; n < 30; n++) await signed(body, forged);
		expect(warn).toHaveBeenCalledTimes(5);

		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("down", { status: 502 })),
		);
		__resetSaleorJwks();
		await signed(body);

		flushStats();
		const summary = vi
			.mocked(console.log)
			.mock.calls.map((call) => String(call[0]))
			.find((line) => line.startsWith("[revalidate-events]"));
		expect(summary).toContain("unauthorized=30 key-unavailable=1");
	});

	it("reports how long a signed notice took to arrive, from issuedAt, in the minute's line", async () => {
		const now = Date.now();
		const issued = (agoMs: number) => new Date(now - agoMs).toISOString();
		for (const agoMs of [100, 200, 300, 1_500]) {
			await signed({ __typename: "ProductUpdated", issuedAt: issued(agoMs), product });
		}
		// A signed notice without issuedAt, and a bearer call of CFM's: no delay for either.
		await signed({ __typename: "ProductUpdated", product });
		await post({ product: { slug: "n1", channel: { slug: "at-eur" } }, issuedAt: issued(50_000) });

		flushStats();
		const summary = vi
			.mocked(console.log)
			.mock.calls.map((call) => String(call[0]))
			.find((line) => line.startsWith("[revalidate-events]"));
		expect(summary).toMatch(/ \| delay ms n=4 p95=1[45]\d\d max=1[45]\d\d$/);
	});

	it("ends its window on its own and prints the summary without another request", async () => {
		vi.useFakeTimers();
		await signed({ __typename: "ProductUpdated", product });
		expect(
			vi.mocked(console.log).mock.calls.some((call) => String(call[0]).startsWith("[revalidate-events]")),
		).toBe(false);

		await vi.advanceTimersByTimeAsync(STATS_WINDOW_MS + 1);
		expect(
			vi.mocked(console.log).mock.calls.some((call) => String(call[0]).startsWith("[revalidate-events]")),
		).toBe(true);
	});
});
