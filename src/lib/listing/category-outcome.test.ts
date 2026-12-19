import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The category itself, the read every category page starts from (2026-11-15: its `COUNT(*)` over 26 000 roof-rack
 * sets was repeated every minute in every market, with the visitor waiting): it keeps its last answer and
 * refreshes it behind the visitor, an empty or absent category is never kept, a fault is an outcome and never
 * an answer, and a change Saleor announces takes the answer out of use.
 */

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({ executePublicGraphQL: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL: mocks.executePublicGraphQL }));

import { expireCategoryAnswers } from "@/lib/listing/category-invalidation";
import {
	__forgetCategoryOutcome,
	prewarmCategoryOutcome,
	readCategoryOutcome,
} from "@/lib/listing/category-outcome";
import { __forgetAllKept } from "@/lib/cache/kept-read";

const SK = "sk-eur";
const LOCALE = "sk-SK";
const category = (count: number, name = "Strešné nosiče") => ({
	ok: true,
	data: {
		category: { id: "c1", name, slug: "stresne-nosice", translation: null, products: { totalCount: count } },
	},
});
const absent = { ok: true, data: { category: null } };
const down = { ok: false, error: { type: "network", isRetryable: true, message: "deadline exceeded" } };
const bikes = "nosice-bicyklov";
const towbar = "nosice-bicyklov-na-tazne-zariadenie";
const items = (n: number) =>
	Array.from({ length: n }, (_, i) => ({
		cursor: "key-" + i,
		node: {
			id: "p-" + i,
			slug: "model-" + i,
			productType: { slug: "bike-carrier" },
			defaultVariant: { sku: i === 100 ? "TK91759" : "sku-" + i },
			isAvailable: true,
		},
	}));
const overview = (edges: ReturnType<typeof items>, slug: string) => ({
	ok: true,
	data: {
		category: {
			...category(edges.length).data.category,
			slug,
			products: { totalCount: edges.length, edges: edges.slice(0, 100) },
			tail: slug === bikes ? { edges: edges.slice(-100) } : null,
		},
	},
});
const continuation = (edges: ReturnType<typeof items>, hasNextPage: boolean) => ({
	ok: true,
	data: { category: { products: { edges, pageInfo: { hasNextPage } } } },
});

beforeEach(() => {
	vi.clearAllMocks();
	vi.useRealTimers();
	__forgetAllKept();
	__forgetCategoryOutcome();
	vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("the category itself", () => {
	it("asks Saleor once for a category that holds products, and keeps the answer", async () => {
		mocks.executePublicGraphQL.mockResolvedValue(category(26_278));
		const first = await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		const again = await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		expect(first.status).toBe("found");
		expect(again).toEqual(first);
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(1);
		expect(mocks.executePublicGraphQL.mock.calls[0]![1].variables).toMatchObject({
			first: 1,
			withIndex: false,
			withTail: false,
			withPriority: false,
		});
	});

	it.each([
		["nosice-bicyklov", true],
		["nosice-bicyklov-na-tazne-zariadenie", false],
		["nosice-bicyklov-na-strechu", false],
		["nosice-lyzi", false],
	] as const)("reads carrier identities with the existing %s lookup", async (slug, withTail) => {
		mocks.executePublicGraphQL.mockResolvedValue(overview(items(12), slug));
		await readCategoryOutcome(slug, SK, LOCALE);
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(1);
		expect(mocks.executePublicGraphQL.mock.calls[0]![1].variables).toMatchObject({
			first: 100,
			withIndex: true,
			withTail,
			withPriority: slug === bikes || slug === towbar,
		});
	});

	it("never keeps an empty category, which ends on its own when the products arrive", async () => {
		mocks.executePublicGraphQL.mockResolvedValueOnce(category(0)).mockResolvedValueOnce(category(3));
		const empty = await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		const stocked = await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		expect(empty.status === "found" && empty.resource.products?.totalCount).toBe(0);
		expect(stocked.status === "found" && stocked.resource.products?.totalCount).toBe(3);
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(2);
	});

	it("does not keep an absent category either", async () => {
		mocks.executePublicGraphQL.mockResolvedValue(absent);
		expect((await readCategoryOutcome("nothing", "sk-eur", LOCALE)).status).toBe("not-found");
		await readCategoryOutcome("nothing", "sk-eur", LOCALE);
		// Base slug, and the translated slug a second time for a foreign market only: `sk` asks once per read.
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(2);
	});

	it("hands a fault back as the outcome it is, with Saleor's own message", async () => {
		mocks.executePublicGraphQL.mockResolvedValue(down);
		const outcome = await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		expect(outcome).toMatchObject({ status: "upstream-error", message: "deadline exceeded" });
	});

	it("keeps the earlier answer when a later read fails, and the visitor never sees the fault", async () => {
		vi.useFakeTimers();
		mocks.executePublicGraphQL.mockResolvedValueOnce(category(26_278));
		await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		await vi.advanceTimersByTimeAsync(5 * 60_000 + 1);
		mocks.executePublicGraphQL.mockResolvedValue(down);

		const stale = await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		await vi.advanceTimersByTimeAsync(10);

		expect(stale.status).toBe("found");
		expect(await readCategoryOutcome("stresne-nosice", SK, LOCALE)).toMatchObject({ status: "found" });
	});

	it("is loaded by the boot warm-up and then answers at once", async () => {
		mocks.executePublicGraphQL.mockResolvedValue(category(26_278));
		await expect(prewarmCategoryOutcome("stresne-nosice", SK, LOCALE)).resolves.toBe(true);
		mocks.executePublicGraphQL.mockClear();
		await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		expect(mocks.executePublicGraphQL).not.toHaveBeenCalled();
	});
});

describe("bounded carrier index", () => {
	it.each([
		[bikes, 189, []],
		[bikes, 200, []],
		[bikes, 201, [1]],
		[bikes, 300, [100]],
		[towbar, 101, [1]],
		[towbar, 200, [100]],
		[towbar, 201, [100, 1]],
		[towbar, 300, [100, 100]],
	] as const)("reads just the uncovered pages of %s (%i products) once", async (slug, count, pages) => {
		const edges = items(count);
		mocks.executePublicGraphQL.mockResolvedValueOnce(overview(edges, slug));
		let start = 100;
		for (const first of pages) {
			mocks.executePublicGraphQL.mockResolvedValueOnce(
				continuation(edges.slice(start, start + first), start + first < count),
			);
			start += first;
		}
		const outcome = await readCategoryOutcome(slug, SK, LOCALE);
		if (outcome.status !== "found") throw new Error(outcome.status);
		const order = outcome.resource.carrierOrder;
		expect(order?.groups.main).toEqual(edges.map(({ node }) => node.id));
		expect(order?.slots?.[0]?.id).toBe("p-100");
		expect(order?.slots?.map(({ cursor }) => cursor)).toEqual(edges.map(({ cursor }) => cursor));
		expect(outcome.resource.products).toEqual({ totalCount: count });
		expect(outcome.resource.tail).toBeUndefined();
		expect(await readCategoryOutcome(slug, SK, LOCALE)).toEqual(outcome);
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(1 + pages.length);
		pages.forEach((first, i) => {
			expect(mocks.executePublicGraphQL.mock.calls[i + 1]![1]).toMatchObject({
				variables: { id: "c1", channel: SK, first, after: "key-" + (99 + 100 * i), withPriority: true },
				cache: "no-store",
				retry: false,
			});
		});
		expect(console.warn).not.toHaveBeenCalled();
	});

	it("logs a shelf above the limit, preserves metadata and skips further requests", async () => {
		mocks.executePublicGraphQL.mockResolvedValueOnce(overview(items(301), bikes));
		const outcome = await readCategoryOutcome(bikes, SK, LOCALE);
		if (outcome.status !== "found") throw new Error(outcome.status);
		expect(outcome.resource.carrierOrder).toBeUndefined();
		expect(outcome.resource.products?.totalCount).toBe(301);
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(1);
		expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/nosice-bicyklov.*301.*300/));
	});

	it("retries missing coverage after a short pause and recovers without waiting five minutes", async () => {
		vi.useFakeTimers();
		const incomplete = overview(items(120), bikes);
		incomplete.data.category.products.edges.pop();
		mocks.executePublicGraphQL
			.mockResolvedValueOnce(incomplete)
			.mockResolvedValueOnce(overview(items(120), bikes));
		expect(await readCategoryOutcome(bikes, SK, LOCALE)).toMatchObject({ resource: { carrierOrder: null } });
		expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/incomplete first page/));
		await vi.advanceTimersByTimeAsync(10_001);
		await readCategoryOutcome(bikes, SK, LOCALE);
		await vi.advanceTimersByTimeAsync(1);
		const refreshed = await readCategoryOutcome(bikes, SK, LOCALE);
		if (refreshed.status !== "found") throw new Error(refreshed.status);
		expect(refreshed.resource.carrierOrder?.slots?.[0]?.id).toBe("p-100");
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(2);
	});

	it.each([
		["failed read", down],
		["missing category", absent],
		["short page", continuation([], true)],
		["unexpected end", continuation(items(101).slice(-1), false)],
		["repeated cursor", continuation(items(1), true)],
	] as const)("logs a %s and keeps the category usable without a partial order", async (_, next) => {
		mocks.executePublicGraphQL.mockResolvedValueOnce(overview(items(201), bikes)).mockResolvedValueOnce(next);
		const answer = await readCategoryOutcome(bikes, SK, LOCALE);
		expect(answer).toMatchObject({
			status: "found",
			resource: { carrierOrder: null, products: { totalCount: 201 } },
		});
		expect(mocks.executePublicGraphQL).toHaveBeenCalledTimes(2);
		expect(console.warn).toHaveBeenCalledWith(
			expect.stringMatching(/carrier order skipped.*nosice-bicyklov.*201/),
		);
	});
});

describe("a change Saleor announces", () => {
	it("a category event makes the next visit wait for the new answer", async () => {
		mocks.executePublicGraphQL.mockResolvedValueOnce(category(26_278, "Staré meno"));
		await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		mocks.executePublicGraphQL.mockResolvedValue(category(26_278, "Nové meno"));

		expect(expireCategoryAnswers(SK, "stresne-nosice", "drop")).toBeGreaterThan(0);

		const outcome = await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		expect(outcome.status === "found" && outcome.resource.name).toBe("Nové meno");
	});

	it("a product event hands the old answer once while the new one is read behind it", async () => {
		mocks.executePublicGraphQL.mockResolvedValueOnce(category(26_278, "Staré"));
		await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		mocks.executePublicGraphQL.mockResolvedValue(category(26_279, "Nové"));

		expireCategoryAnswers(SK, "stresne-nosice", "stale");

		const once = await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		expect(once.status === "found" && once.resource.name).toBe("Staré");
		await new Promise((resolve) => setTimeout(resolve, 5));
		const next = await readCategoryOutcome("stresne-nosice", SK, LOCALE);
		expect(next.status === "found" && next.resource.name).toBe("Nové");
	});

	it("leaves the same category in another channel alone", async () => {
		mocks.executePublicGraphQL.mockResolvedValue(category(10));
		await readCategoryOutcome("stresne-nosice", "cz-czk", "cs-CZ");
		expect(expireCategoryAnswers(SK, "stresne-nosice", "drop")).toBe(0);
	});
});
