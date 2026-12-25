import { beforeEach, describe, expect, it, vi } from "vitest";
import { notFound, redirect } from "next/navigation";
import nextPkg from "next/package.json" with { type: "json" };
import { MIN_PRERENDERABLE_EXPIRE, MIN_SHELL_STALE } from "next/dist/server/use-cache/constants";

const cacheLife = vi.fn();
vi.mock("next/cache", () => ({ cacheLife: (...args: unknown[]) => cacheLife(...args) }));

import {
	DECORATION_FAULT_CACHE_LIFE,
	FAULT_CACHE_LIFE,
	answered,
	faulted,
	faultedDecoration,
	forgetLastGood,
	rememberBriefly,
	settle,
	valueOrLastGood,
	valueOrThrow,
} from "./cache-fault";

beforeEach(() => {
	cacheLife.mockReset();
	forgetLastGood();
});

describe("answered", () => {
	it("carries the value and leaves the entry's lifetime alone", () => {
		expect(answered({ a: 1 })).toEqual({ ok: true, value: { a: 1 } });
		expect(answered(null)).toEqual({ ok: true, value: null });
		expect(cacheLife).not.toHaveBeenCalled();
	});
});

describe("rememberBriefly", () => {
	it("shortens the entry being filled to the fault lifetime", () => {
		rememberBriefly();
		expect(cacheLife).toHaveBeenCalledTimes(1);
		expect(cacheLife).toHaveBeenCalledWith(FAULT_CACHE_LIFE);
	});
});

describe("FAULT_CACHE_LIFE", () => {
	it("is fresh for seconds", () => {
		expect(FAULT_CACHE_LIFE.revalidate).toBeGreaterThan(0);
		expect(FAULT_CACHE_LIFE.revalidate).toBeLessThanOrEqual(10);
	});

	// Below Next's floors the entry is left out of the static shell and becomes a dynamic hole, and a
	// hole outside <Suspense> fails the prerender exactly as a throw does: the brevity of the fault
	// is `revalidate`'s job and nothing else's. Read from Next itself, so a raised floor fails here.
	it("keeps the floors an entry needs to sit in a static shell", () => {
		expect(FAULT_CACHE_LIFE.stale).toBeGreaterThanOrEqual(MIN_SHELL_STALE);
		expect(FAULT_CACHE_LIFE.expire).toBeGreaterThanOrEqual(MIN_PRERENDERABLE_EXPIRE);
		expect(FAULT_CACHE_LIFE.revalidate).toBeLessThanOrEqual(FAULT_CACHE_LIFE.expire);
	});
});

describe("faulted", () => {
	it("carries the message and shortens the entry to the fault lifetime", () => {
		expect(faulted("[Thing] unavailable: HTTP 503")).toEqual({
			ok: false,
			message: "[Thing] unavailable: HTTP 503",
		});
		expect(cacheLife).toHaveBeenCalledTimes(1);
		expect(cacheLife).toHaveBeenCalledWith(FAULT_CACHE_LIFE);
	});
});

describe("faultedDecoration", () => {
	it("remembers the fault of a decorative read for minutes, with the floors a static shell needs", () => {
		expect(faultedDecoration("shelf unavailable")).toEqual({ ok: false, message: "shelf unavailable" });
		expect(cacheLife).toHaveBeenCalledWith(DECORATION_FAULT_CACHE_LIFE);
		expect(DECORATION_FAULT_CACHE_LIFE.revalidate).toBeGreaterThanOrEqual(60);
		expect(DECORATION_FAULT_CACHE_LIFE.stale).toBeGreaterThanOrEqual(MIN_SHELL_STALE);
		expect(DECORATION_FAULT_CACHE_LIFE.expire).toBeGreaterThanOrEqual(MIN_PRERENDERABLE_EXPIRE);
		expect(DECORATION_FAULT_CACHE_LIFE.revalidate).toBeLessThanOrEqual(DECORATION_FAULT_CACHE_LIFE.expire);
	});
});

describe("valueOrThrow", () => {
	it("hands the value to the caller", () => {
		expect(valueOrThrow(answered([1, 2]))).toEqual([1, 2]);
		expect(valueOrThrow(answered(null))).toBeNull();
	});

	it("throws the fault with the message the reader used to throw", () => {
		expect(() => valueOrThrow(faulted("[Thing] unavailable: HTTP 503"))).toThrow(
			"[Thing] unavailable: HTTP 503",
		);
	});
});

describe("settle", () => {
	it("answers with what the body returned", async () => {
		await expect(settle(async () => 42)).resolves.toEqual({ ok: true, value: 42 });
		expect(cacheLife).not.toHaveBeenCalled();
	});

	it("takes what the body threw as a fault, kept for seconds, and never throws itself", async () => {
		const read = await settle(async () => {
			throw new Error("[Listing] prices unavailable for stresne-nosice: deadline exceeded");
		});
		expect(read).toEqual({
			ok: false,
			message: "[Listing] prices unavailable for stresne-nosice: deadline exceeded",
		});
		expect(cacheLife).toHaveBeenCalledWith(FAULT_CACHE_LIFE);
	});

	it("takes a thrown non-Error as a fault too", async () => {
		await expect(
			settle(async () => {
				throw "a bare string";
			}),
		).resolves.toEqual({ ok: false, message: "a bare string" });
	});

	it("hands Next's own control flow back to Next: it is not a fault", async () => {
		await expect(settle(async () => notFound())).rejects.toMatchObject({
			digest: expect.stringContaining("NEXT_HTTP_ERROR_FALLBACK"),
		});
		await expect(settle(async () => redirect("/sk"))).rejects.toMatchObject({
			digest: expect.stringContaining("NEXT_REDIRECT"),
		});
		expect(cacheLife).not.toHaveBeenCalled();
	});
});

/**
 * What this whole module rests on, and what vitest cannot show — it needs the build pipeline.
 * Established on production builds (`next build` + `next start`) with an upstream that was made to
 * fail one operation at a time: on 16.3.6 on 2026-10-06 (a fake Saleor and a fake CMS), and again on
 * 2026-12-18 on 16.3.6 and 16.5.3 side by side, in a small app with `cacheComponents` whose pages call
 * this module's own readers (one channel prerendered by the build, the visits made to another one):
 *
 *  1. An error thrown out of a `"use cache"` function, which the caller catches.
 *     Up to 16.3.6 it fails the static prerender it happens in: the build's own `Error:` line, then a
 *     500 for the visitor whose request was being prerendered (no stored shell yet, a shell past
 *     `expire`, a tag expired by `/api/revalidate`), on every visit until the upstream answers.
 *     On 16.5.3 the `Error:` line is still printed, once, but the prerender is kept: the visitor gets
 *     200 without that part, and the page is stored that way for the lifetime the reader asked for
 *     (`s-maxage=3600` for `hours`). The upstream was not asked again when it answered. So a throw is
 *     no longer a 500, it is an outage that is remembered.
 *  2. The same reader handing the fault out as a value: the page renders without that part and
 *     answers 200, on both versions.
 *  3. `cacheLife(FAULT_CACHE_LIFE)` called after the awaits, in the fault branch, shortens an entry
 *     that asked for `hours` (the page says `s-maxage=5`): the next prerender after a few seconds asks
 *     again, and the shell it makes shows the part again. Shorter `stale` or `expire` is a dynamic
 *     hole and a failed render. On both versions.
 *  4. An error caught INSIDE the cache function (`settle`) is never reported, and the page behaves as
 *     in 2 and 3. On both versions.
 *
 * So this pins the version. If Next is upgraded, repeat the failure matrix on a production build
 * before the constant is changed. The module is needed on 16.5.3 for a reason other than the one it
 * was written for: without it a fault is no longer a 500, it is kept for hours.
 */
describe("the cache-fault pattern is version-pinned", () => {
	const VERIFIED_AGAINST = "16.5.3";

	it(`was verified on next@${VERIFIED_AGAINST}`, () => {
		expect(
			nextPkg.version,
			`Next changed from ${VERIFIED_AGAINST} to ${nextPkg.version}. Re-verify on a production build ` +
				`(1) what an error thrown out of "use cache" does to the prerender and to the stored page, that ` +
				`(2) a fault handed out as a value leaves the page at 200, and that (3) cacheLife(FAULT_CACHE_LIFE) ` +
				`in the fault branch still shortens the entry, before updating this constant. See src/lib/cache-fault.ts.`,
		).toBe(VERIFIED_AGAINST);
	});
});

describe("valueOrLastGood", () => {
	it("hands out the value and keeps it for the next fault", () => {
		expect(valueOrLastGood("hero", answered("photo-1"))).toBe("photo-1");
		expect(valueOrLastGood("hero", { ok: false, message: "queue refused" })).toBe("photo-1");
		// The newest good answer is the one that is kept.
		valueOrLastGood("hero", answered("photo-2"));
		expect(valueOrLastGood("hero", { ok: false, message: "queue refused" })).toBe("photo-2");
	});

	it("throws a fault when nothing was ever kept for that key, and for another key", () => {
		valueOrLastGood("hero", answered("photo-1"));
		expect(() => valueOrLastGood("tiles", { ok: false, message: "unavailable" })).toThrow("unavailable");
	});
});
