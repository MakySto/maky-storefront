import type { ListingTypesReader } from "./listing/listing-types";
import { liveMarkets } from "./market-state";

const running = new Set<Promise<void>>();

/**
 * ListingProductTypes has no market or language. Keep one complete answer for this
 * sequential boot pass only. A failed read leaves the next warm-up free to try again.
 * Subsequent search rebuilds and page requests use their own regular readers.
 */
function bootTypes(): ListingTypesReader {
	let types: Awaited<ReturnType<ListingTypesReader>> | undefined;
	return async () => {
		if (!types) {
			const { readListingTypes } = await import("./listing/listing-types");
			types = await readListingTypes(AbortSignal.timeout(8_000));
		}
		return types;
	};
}

/** One slow workload at a time. Even an import failure must leave the next step runnable. */
async function warm(name: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
	} catch (error) {
		console.warn(`[${name}] warm-up failed:`, error instanceof Error ? error.message : error);
	}
}

/** Starts in the background. The first live market (Slovakia when live) no longer waits for
 * all other categories and brand counts before it can serve its own search results. */
export function startBootWarmups({
	brands,
	sitemap,
	categories = false,
	search = false,
}: {
	readonly brands: boolean;
	readonly sitemap: boolean;
	readonly search?: boolean;
	readonly categories?: boolean;
}): void {
	const chain = (async () => {
		const markets = liveMarkets();
		const readTypes = bootTypes();
		const warmCategories = (batch: readonly string[]) =>
			warm("categories", async () => {
				const { prewarmBigCategories } = await import("./listing/category-prewarm");
				await prewarmBigCategories({ markets: batch, readTypes });
			});
		const warmSearch = (batch: readonly string[]) =>
			warm("search", async () => {
				const { prewarmShelfIndexes } = await import("./search/shelf-source");
				await prewarmShelfIndexes(batch, readTypes);
			});

		if (categories) await warmCategories(markets.slice(0, 1));
		if (search) await warmSearch(markets.slice(0, 1));
		if (categories && markets.length > 1) await warmCategories(markets.slice(1));
		if (brands) await warm("brands", async () => (await import("./brands/catalog")).prewarmBrandMakers());
		if (search && markets.length > 1) await warmSearch(markets.slice(1));
		if (sitemap)
			await warm("sitemap", async () => (await import("./seo/product-walk")).prewarmProductWalks());
	})();
	running.add(chain);
	void chain.finally(() => running.delete(chain));
}

/** For tests: resolves when every chain started so far has run to its end. */
export async function __bootWarmupsSettled(): Promise<void> {
	await Promise.all([...running]);
}
