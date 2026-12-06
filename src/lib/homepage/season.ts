import { cacheLife } from "next/cache";
import { isChainSeason } from "./hero-choice";

/**
 * Whether today is in the snow-chain season (`isChainSeason`), for the homepage.
 *
 * The clock is read inside a cache entry on purpose. Under `cacheComponents` a page's static shell may
 * not read the current time (Next refuses it, and a route rendered on demand answers 500, see
 * `lib/cache/expiring-memo.ts`); inside "use cache" it may, and the answer is kept with the entry.
 * An hour is the granularity: on 1 November and 1 April the homepage changes within the hour.
 */
export async function chainSeasonNow(): Promise<boolean> {
	"use cache";
	cacheLife("hours");
	return isChainSeason(new Date());
}
