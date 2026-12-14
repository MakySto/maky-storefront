import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants.js";
import { createDefaultCacheHandler } from "next/dist/server/lib/cache-handlers/default.js";
import type { CacheEntry } from "next/dist/server/lib/cache-handlers/types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveNextConfig } from "../../next.config.js";
import handler, { createByteCache } from "../../use-cache-handler.mjs";

function entry(text: string, overrides: Partial<CacheEntry> = {}): CacheEntry {
	return {
		value: new Response(text).body!,
		tags: [],
		timestamp: Date.now() - 1000,
		stale: 30,
		revalidate: 60,
		expire: 300,
		...overrides,
	};
}

function pendingEntry() {
	let resolve!: (value: CacheEntry) => void;
	const promise = new Promise<CacheEntry>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

async function read(cache: typeof handler, key: string) {
	const hit = await cache.get(key, []);
	return hit && new Response(hit.value).text();
}

describe("the production use cache handler", () => {
	afterEach(() => vi.unstubAllEnvs());

	it.each([PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER])(
		"uses the same byte store for both public cache kinds in %s",
		async (phase) => {
			vi.stubEnv("NEXT_OUTPUT", "");
			const { cacheHandlers } = resolveNextConfig(phase, () => 0);
			expect(cacheHandlers?.default).toBeTypeOf("string");
			expect(cacheHandlers?.remote).toBe(cacheHandlers?.default);
			expect((await import(/* @vite-ignore */ cacheHandlers!.default!)).default).toBe(handler);
		},
	);

	it("leaves development and the standalone build alone", () => {
		expect(resolveNextConfig(PHASE_DEVELOPMENT_SERVER).cacheHandlers).toBeUndefined();
		vi.stubEnv("NEXT_OUTPUT", "standalone");
		expect(resolveNextConfig(PHASE_PRODUCTION_BUILD, () => 0).cacheHandlers).toBeUndefined();
	});

	it("isolates hits from the source buffer, each other and cancelled readers", async () => {
		const cache = createByteCache(1024);
		const source = new Uint8Array(64 * 1024);
		source.set([1, 0, 255, 4], 20);
		const value = new ReadableStream<Uint8Array>({
			start(c) {
				c.enqueue(source.subarray(20, 22));
				c.enqueue(source.subarray(22, 24));
				c.close();
			},
		});
		await cache.set("a", Promise.resolve(entry("", { value, tags: ["original"] })));
		source.fill(0);
		const first = (await cache.get("a", []))!;
		first.tags.push("mutated");
		(await first.value.getReader().read()).value!.fill(0);
		await (await cache.get("a", []))!.value.cancel();
		const hit = (await cache.get("a", []))!;
		expect(hit.tags).toEqual(["original"]);
		expect([...new Uint8Array(await new Response(hit.value).arrayBuffer())]).toEqual([1, 0, 255, 4]);
	});

	it("evicts by recency, charges metadata and skips oversized entries", async () => {
		const cache = createByteCache(1024);
		const data = "x".repeat(200);
		for (const key of ["a", "b"]) await cache.set(key, Promise.resolve(entry(data)));
		expect(await read(cache, "a")).toBe(data);
		await cache.set("c", Promise.resolve(entry(data)));
		expect(await read(cache, "b")).toBeUndefined();
		await cache.set("huge", Promise.resolve(entry("x".repeat(2048))));
		await cache.set("tags", Promise.resolve(entry("", { tags: ["x".repeat(1024)] })));
		expect(await read(cache, "huge")).toBeUndefined();
		expect(await read(cache, "tags")).toBeUndefined();
		expect(await read(cache, "a")).toBe(data);
		expect(await read(cache, "c")).toBe(data);
	});

	it("preserves Next's revalidation, including tag changes from other handlers", async () => {
		const cache = createByteCache(4096);
		const next = createDefaultCacheHandler(4096);
		const tag = "product:byte-cache-test";
		const original = entry("product", { tags: [tag] });
		await cache.set("a", Promise.resolve(original));
		expect(await cache.get("a", [])).toMatchObject({ stale: 30, revalidate: 60, expire: 300 });
		await next.updateTags([tag], { expire: 600 });
		expect(await cache.get("a", [])).toMatchObject({ revalidate: -1 });
		expect(await cache.getExpiration([tag])).toBe(await next.getExpiration([tag]));
		await cache.updateTags([tag]);
		const expiredAt = await next.getExpiration([tag]);
		expect(expiredAt).toBeGreaterThan(original.timestamp);
		// Next writes the expiry as a whole millisecond (`Math.round`) and compares it with a clock that has
		// fractions, so for up to half a millisecond a tag expired just now is not expired yet, with Next's own
		// handler as with this one. Read once the clock has passed the moment Next wrote.
		while (performance.timeOrigin + performance.now() < expiredAt) {
			await new Promise((resolve) => setTimeout(resolve, 1));
		}
		expect(await read(cache, "a")).toBeUndefined();
	});

	it.each([{ expire: 0 }, { expire: -1 }, { revalidate: 0 }, { timestamp: Date.now() - 61_000 }])(
		"does not serve dynamic or expired entries %o",
		async (overrides) => {
			const cache = createByteCache(1024);
			await cache.set("a", Promise.resolve(entry("old", overrides)));
			expect(await read(cache, "a")).toBeUndefined();
		},
	);

	it("waits for a fill and prevents an older completion from replacing a newer answer", async () => {
		const cache = createByteCache(4096);
		const older = pendingEntry();
		const newer = pendingEntry();
		const first = cache.set("a", older.promise);
		const second = cache.set("a", newer.promise);
		const during = read(cache, "a");
		newer.resolve(entry("new"));
		await second;
		expect(await during).toBe("new");
		older.resolve(entry("old"));
		await first;
		expect(await read(cache, "a")).toBe("new");
	});

	it("releases waiters on failed writes, discards partial data and permits a retry", async () => {
		const cache = createByteCache(4096);
		const failed = cache.set("a", Promise.reject(new Error("render failed")));
		expect(await read(cache, "a")).toBeUndefined();
		await failed;
		const broken = new ReadableStream<Uint8Array>({
			start(c) {
				c.enqueue(new Uint8Array([42]));
			},
			pull(c) {
				c.error(new Error("incomplete"));
			},
		});
		await cache.set("a", Promise.resolve(entry("", { value: broken })));
		expect(await read(cache, "a")).toBeUndefined();
		await cache.set("a", Promise.resolve(entry("retry")));
		expect(await read(cache, "a")).toBe("retry");
	});
});
