import { INTERNAL_TOKEN_HEADER, internalLoopbackToken } from "@/lib/internal-token";
import { reviewMarketSlugs } from "./market-list";

/**
 * Once a minute this process asks itself, over loopback, to do the work of `watch.ts`. Next lets a cached copy be
 * dropped only while a request is being answered, and a timer is not one.
 */
export const WATCH_PATH = "/api/internal/reviews-watch";
const EVERY_MS = 60_000;
/** The first look waits until the server listens. */
const FIRST_MS = 5_000;
/** Shorter than the pause, so that two looks never run at once. */
const TIMEOUT_MS = 50_000;

const TIMER = Symbol.for("maky.reviews.watch-timer");
const scope = globalThis as typeof globalThis & { [TIMER]?: ReturnType<typeof setTimeout> };

export async function lookOnce(port = process.env.PORT, fetchImpl: typeof fetch = fetch): Promise<string> {
	// Read every time: a market can only be switched by a restart, but an unset one must cost nothing.
	if (reviewMarketSlugs().length === 0) return "off";
	if (!port || !/^\d{1,5}$/.test(port)) return "no-port";
	try {
		const response = await fetchImpl(`http://127.0.0.1:${port}${WATCH_PATH}`, {
			method: "POST",
			headers: { [INTERNAL_TOKEN_HEADER]: internalLoopbackToken() },
			signal: AbortSignal.timeout(TIMEOUT_MS),
			cache: "no-store",
			redirect: "manual",
		});
		return response.ok ? "ok" : `http-${response.status}`;
	} catch (error) {
		return error instanceof Error ? error.name : "unknown";
	}
}

/** Starts it once per process. The process never waits for it to end. */
export function startReviewsWatch(): void {
	if (scope[TIMER]) return;
	let last = "ok";
	const next = (after: number): void => {
		scope[TIMER] = setTimeout(async () => {
			const result = await lookOnce();
			// Said when it changes, not every minute.
			if (result !== last && result !== "off") console.warn(`[reviews-watch] ${result}`);
			last = result;
			next(EVERY_MS);
		}, after);
		scope[TIMER].unref();
	};
	next(FIRST_MS);
}
