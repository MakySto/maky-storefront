/**
 * Where ratings and questions may exist, small enough for the proxy to load. The texts themselves are in
 * `copy/`, and `market-list.test.ts` holds the two together.
 */

/** Markets whose own texts somebody has written and checked. Any other market stays off, whatever is set. */
export const WRITTEN_MARKETS: readonly string[] = ["sk"];

const MARKETS = "MAKY_REVIEWS_MARKETS";

/** A comma separated setting, read on every call: a restart is enough and no build carries it. */
export const listed = (name: string): ReadonlySet<string> =>
	new Set(
		(process.env[name] ?? "")
			.split(",")
			.map((entry) => entry.trim())
			.filter(Boolean),
	);

/** The markets that are switched on in this process, by their address. */
export function reviewMarketSlugs(): readonly string[] {
	const on = listed(MARKETS);
	return WRITTEN_MARKETS.filter((slug) => on.has(slug));
}
