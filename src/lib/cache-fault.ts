import { cacheLife } from "next/cache";
import { unstable_rethrow } from "next/navigation";

/**
 * Handing an upstream fault out of a `"use cache"` function: as a value, never as a throw.
 *
 * ## What a throw costs
 *
 * Every cached reader here used to THROW on a fault, for a sound reason: Next stores a value and
 * does not store a rejection, so an outage was never remembered as "no photos", "no brands" or
 * "this product does not exist". Every caller caught the error and rendered the page without that
 * part.
 *
 * What the pattern missed is what Next does with a throw while it PRERENDERS a page. The error is
 * reported the moment the cache function throws (it is the `⨯ Error: …` line in the log) and goes on
 * a list that Next reads again once the page is rendered: anything on it fails the prerender, whether
 * or not the caller caught it (`renderToHTMLOrFlight`, the check on `digestErrorsMap`). A page is
 * prerendered when it is built, when it is requested and has no stored shell yet (every product URL
 * in a market nobody has visited), when its shell is past its `expire`, and when `/api/revalidate`
 * has expired one of its tags. In all four the visitor is waiting for the result, so ONE optional
 * reader failing — the scenery photos, the brand strip, a price filter — was a 500 for them, on a
 * page that could have been shown without it. Reproduced on a production build with a fake Saleor
 * and a fake CMS, one failing operation at a time.
 *
 * That is Next up to 16.3.6. On 16.5.3 (compared side by side on 2026-12-18) the throw is still
 * reported, but the prerender is kept: the visitor gets the page without that part, and the page is
 * stored that way for the lifetime the reader asked for, an hour for `hours`, without the upstream
 * being asked again. A throw is then no longer a 500, it is an outage remembered for the life of the
 * entry, which is the very thing the readers threw to avoid. What follows prevents both.
 *
 * ## What a reader does instead
 *
 * The cached function returns what it found as a `CachedRead`: `answered(value)`, or
 * `faulted(message)` for a fault. The exported reader wraps it in `valueOrThrow`, OUTSIDE the cache,
 * so its callers keep exactly the contract they had — it resolves, or it throws and they catch —
 * and an error thrown there never crosses the cache boundary, so Next never sees it.
 *
 *     async function readThing(id: string): Promise<CachedRead<Thing>> {
 *       "use cache";
 *       cacheLife("hours");
 *       const result = await fetchThing(id);
 *       if (!result.ok) return faulted(`[Thing] unavailable: ${result.error.message}`);
 *       return answered(result.data);
 *     }
 *
 *     export async function getThing(id: string): Promise<Thing> {
 *       return valueOrThrow(await readThing(id));
 *     }
 *
 * ## A fault is remembered for seconds, not for the entry's life
 *
 * The entry would otherwise keep the lifetime of the reader (`hours`), and an outage would be shown
 * for hours. `faulted` gives it `FAULT_CACHE_LIFE` instead: fresh for 5 seconds, so a prerender
 * that comes after them asks again (a stale entry is a miss when Next prerenders), and the page's
 * shell, which lives as long as its shortest entry, is regenerated with it. That is as close to
 * "never remembered" as a value can be: the page is what it was with a throw, minus the 500, and it
 * is whole again on the first view after the upstream is.
 *
 * The profile cannot be shorter. Next keeps an entry out of the static shell when its `expire` is
 * under 300 s (`MIN_PRERENDERABLE_EXPIRE`) or its `revalidate` is 0; the entry is then a dynamic
 * hole, and a hole outside `<Suspense>` fails the prerender just as a throw does. `stale` has the
 * same 300 s floor (`MIN_SHELL_STALE`). So 300 s it is for both, and `revalidate` carries the
 * brevity.
 *
 * Nothing inside a `"use cache"` function may `throw`: `cache-fault.guard.test.ts` reads the source
 * and fails on it.
 */
export type CachedRead<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly message: string };

/**
 * How long a cached fault is remembered. `revalidate` is the point: 5 s, then a prerender asks
 * again. `stale` and `expire` are Next's floors for an entry that may sit in a static shell (300 s
 * each); anything lower makes the entry dynamic. `cacheLife` keeps the lowest value of each field
 * over all its calls, so a reader that asked for `hours` and meets a fault ends up with these.
 */
export const FAULT_CACHE_LIFE = { stale: 300, revalidate: 5, expire: 300 } as const;

export function answered<T>(value: T): CachedRead<T> {
	return { ok: true, value };
}

/**
 * Shortens the entry being filled to the fault lifetime. Only inside a `"use cache"` function.
 * `faulted` does it for you; call it directly when the fault travels in the reader's own result
 * type, as the `upstream-error` outcome of `@/lib/saleor/resource-outcome` does.
 */
export function rememberBriefly(): void {
	cacheLife(FAULT_CACHE_LIFE);
}

/** An upstream fault as a value, remembered for seconds. Only inside a `"use cache"` function. */
export function faulted(message: string): CachedRead<never> {
	rememberBriefly();
	return { ok: false, message };
}

/**
 * How long the fault of a read that only DECORATES a page is remembered: two minutes, then asked
 * again. Same floors as `FAULT_CACHE_LIFE`; only `revalidate` differs.
 *
 * Seconds are right for a read the page needs. For a part the page is complete without, they turn
 * a slow Saleor into a loop: every view after the fifth second asks again, the asking keeps Saleor
 * slow, and the part keeps failing. The homepage's featured shelves did exactly that on the deploy of
 * 2026-11-29 (20:22 to 20:41 UTC): 206 faults of the SK homepage, which the deploy's own probe
 * requested every 0.5 s, while crawlers met 681 answers 503 on product pages.
 */
export const DECORATION_FAULT_CACHE_LIFE = { stale: 300, revalidate: 120, expire: 300 } as const;

/** A fault of a decorative read, remembered for minutes. Only inside a `"use cache"` function. */
export function faultedDecoration(message: string): CachedRead<never> {
	cacheLife(DECORATION_FAULT_CACHE_LIFE);
	return { ok: false, message };
}

/** Outside the cache: the value, or the fault thrown the way the reader always threw it. */
export function valueOrThrow<T>(read: CachedRead<T>): T {
	if (!read.ok) throw new Error(read.message);
	return read.value;
}

const LAST_GOOD = Symbol.for("maky.last-good-reads");
const lastGoodScope = globalThis as typeof globalThis & {
	[LAST_GOOD]?: Map<string, unknown>;
};
/** What is kept: a few dozen decorations, never one entry per visitor. */
const LAST_GOOD_MAX_ENTRIES = 200;

/**
 * Outside the cache: the value, or, when the read faulted, the last value this process was given for `key`.
 *
 * For what DECORATES a page and changes rarely (the photo behind the home page's hero, the pictures of its
 * category tiles). When such a read is refused or times out while Saleor is busy, the entry that held the good
 * photo is replaced by a fault that is remembered for seconds, and the page loses its photo for as long as
 * the line is long (2026-12-25: no hero photo on the home page of any market). The answer that was good a minute
 * ago is a better page than a page without it. It is not for anything a visitor decides on, a price or a stock
 * line: those throw, as `valueOrThrow` does. With nothing kept it throws too.
 *
 * No clock here, on purpose: a render may not read one (`Date.now()` fails the prerender of the page), so a kept
 * answer has no age. It stands in until the next good read replaces it, which is the next time Saleor answers.
 */
export function valueOrLastGood<T>(key: string, read: CachedRead<T>): T {
	const kept = (lastGoodScope[LAST_GOOD] ??= new Map());
	if (read.ok) {
		kept.delete(key);
		kept.set(key, read.value);
		while (kept.size > LAST_GOOD_MAX_ENTRIES) kept.delete(kept.keys().next().value as string);
		return read.value;
	}
	if (kept.has(key)) return kept.get(key) as T;
	throw new Error(read.message);
}

/** Test seam: forget what was kept. */
export function forgetLastGood(): void {
	lastGoodScope[LAST_GOOD]?.clear();
}

/**
 * For a reader whose body throws deep inside, in code that is not worth rewriting into returns:
 * run it here, inside the cache function, and take what it threw as the fault. Next's own control
 * flow — `notFound()`, a redirect, a prerender being interrupted — is not a fault and passes through.
 */
export async function settle<T>(read: () => Promise<T>): Promise<CachedRead<T>> {
	try {
		return answered(await read());
	} catch (error) {
		unstable_rethrow(error);
		return faulted(error instanceof Error ? error.message : String(error));
	}
}
