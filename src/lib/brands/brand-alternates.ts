import { CHANNEL_MAP } from "@/lib/channel-map";
import { indexableMarkets } from "@/lib/market-state";
import { languageAlternatesFor } from "@/lib/seo/hreflang";

import { stockedBrandSlugs } from "./catalog";

/**
 * hreflang for one maker's page: the markets that sell the maker and may be indexed.
 *
 * `/sk/znacky/nordrive` and `/cz/znacky/nordrive` are the same maker in two markets, and neither named the
 * other (audit of 2026-12-13, M-23: 0 alternates on both). The proof that the page exists in a market is the
 * list of makers its channel sells (`stockedBrandSlugs`), the same list the page itself, the proxy's 404 and
 * the sitemap use, so an alternate never names a page that answers "not found" or `noindex`.
 *
 * Exact markets, not languages: `de` and `at` are two storefronts on two channels, `us` and `ca` likewise, and
 * each answers for itself. The locale of each entry is the market's own (`languageAlternatesFor`), so
 * `de-AT` and `en-CA` stay what they are.
 *
 * Fails closed. A cluster has to be reciprocal or the whole of it is ignored, so when ANY indexable market's
 * list cannot be read in time, none is said: a missing annotation, never a half one. The read itself goes on
 * (it is kept, `catalog.ts`), so the next request finds it.
 */
const WAIT_MS = 3_000;

export async function brandAlternates(
	currentMarket: string,
	brandSlug: string,
	waitMs: number = WAIT_MS,
): Promise<Record<string, string> | undefined> {
	const markets = indexableMarkets();
	// A page that is itself not indexable nominates no cluster.
	if (!markets.includes(currentMarket)) return undefined;

	const asked = Promise.all(
		markets.map(async (market) => {
			const channel = CHANNEL_MAP[market]?.saleorSlug;
			if (!channel) throw new Error(`no channel for ${market}`);
			return { market, sells: (await stockedBrandSlugs(channel)).has(brandSlug) };
		}),
	);
	// The late answer must not become an unhandled rejection.
	asked.catch(() => undefined);

	let timer: ReturnType<typeof setTimeout> | undefined;
	const answers = await Promise.race([
		asked.catch(() => null),
		new Promise<null>((resolve) => {
			timer = setTimeout(() => resolve(null), waitMs);
		}),
	]).finally(() => clearTimeout(timer));
	if (!answers) return undefined;

	const selling = answers.filter((answer) => answer.sells).map((answer) => answer.market);
	if (!selling.includes(currentMarket)) return undefined;
	return languageAlternatesFor(selling, `/znacky/${brandSlug}`);
}
