import { CHANNEL_MAP, DEFAULT_MARKET } from "@/lib/channel-map";
import type { ListingTypesReader } from "./listing-types";
import { prewarmCategoryFacets } from "./category-facets";
import { getLocaleFromChannel } from "@/config/locale";
import { prewarmCategoryNavigation } from "./category-navigation";
import { prewarmCategoryOutcome } from "./category-outcome";
import { prewarmCategoryPriceBands } from "./category-prices";

/**
 * The categories whose first read after a start is the slow one, and which are big enough for that to be
 * a certainty and not a guess: the roof-rack sets, 25 000 products in the Slovak channel, where Saleor
 * needs 1.5 to 1.9 s for the price bands and for the row of sub-categories (measured 2026-11-15). Other
 * categories normally start on demand. The Slovak bike shelf also needs its filters ready at boot.
 *
 * Keyed by Saleor's base slug, the slug the page asks with.
 */
const BIG_CATEGORIES: readonly string[] = ["stresne-nosice"];

const GAP_MS = 500;

/**
 * Reads the category itself, its price bands and its row of sub-categories of the big categories into the process, one market
 * after the other, so that the first visitors after a restart find them kept instead of waiting 2 s for
 * them or going without (`@/lib/cache/kept-read`). It is what the first visit would have done, only
 * earlier and with all the time Saleor needs. Never rejects: a read that fails is left to the visit.
 */
export async function prewarmBigCategories({
	markets,
	readTypes,
	gapMs = GAP_MS,
}: {
	readonly markets: readonly string[];
	readonly readTypes: ListingTypesReader;
	readonly gapMs?: number;
}): Promise<void> {
	const started = Date.now();
	const channels = [
		...new Set(
			markets
				.map((market) => CHANNEL_MAP[market]?.saleorSlug)
				.filter((channel): channel is string => Boolean(channel)),
		),
	];
	let held = 0;
	let asked = 0;
	for (const channel of channels) {
		for (const slug of BIG_CATEGORIES) {
			asked += 1;
			try {
				// Together, they are three different questions of different Saleor resolvers.
				const [outcome, bands, navigation] = await Promise.all([
					prewarmCategoryOutcome(slug, channel, getLocaleFromChannel(channel)),
					prewarmCategoryPriceBands(slug, channel, true),
					prewarmCategoryNavigation(slug, channel, readTypes),
				]);
				if (outcome && bands && navigation) held += 1;
			} catch {
				// Leave this category to the first visit.
			}
			if (gapMs > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
		}
		// In the cold SK bike listing both filters hit their 2 s visit budget. Keep
		// only the bands and counts, never individual offers. The other markets
		// continue to load these on demand.
		if (channel === CHANNEL_MAP[DEFAULT_MARKET]?.saleorSlug) {
			const slug = "nosice-bicyklov";
			const [bands, facets] = await Promise.all([
				prewarmCategoryPriceBands(slug, channel, false),
				prewarmCategoryFacets(slug, channel),
			]);
			if (!bands || !facets) console.warn(`[categories] incomplete filters for ${channel}/${slug} at boot`);
		}
	}
	console.log(
		`[categories] warm-up: ${held} of ${asked} big categories kept in ${Math.round(
			(Date.now() - started) / 1000,
		)} s`,
	);
}
