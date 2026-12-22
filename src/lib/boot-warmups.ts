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
 * all other categories before it can serve its own search results and brand list. */
export function startBootWarmups({
	brands,
	sitemap,
	categories = false,
	search = false,
	home = false,
}: {
	readonly brands: boolean;
	readonly sitemap: boolean;
	readonly search?: boolean;
	readonly categories?: boolean;
	readonly home?: boolean;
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

		let pass: ReturnType<typeof import("./brands/catalog").createBrandWarmup> | undefined;
		const warmBrands = (batch: readonly string[]) =>
			warm("brands", async () => {
				pass ??= (await import("./brands/catalog")).createBrandWarmup();
				await pass(batch);
			});

		const warmHome = (batch: readonly string[]) =>
			warm("homepage-shelves", async () =>
				(await import("./homepage/featured")).prewarmFeaturedShelves(batch),
			);

		const first = markets.slice(0, 1);
		const rest = markets.slice(1);
		if (home) await warmHome(first);
		if (categories) await warmCategories(first);
		if (search) await warmSearch(first);
		if (brands) await warmBrands(first);
		if (home && rest.length) await warmHome(rest);
		if (categories && rest.length) await warmCategories(rest);
		if (brands && rest.length) await warmBrands(rest);
		if (search && rest.length) await warmSearch(rest);
		// Whatever markets a slow Saleor kept from it, tried again: before the long walk, and once after it.
		if (brands) await warmBrands([]);
		if (sitemap)
			await warm("sitemap", async () => (await import("./seo/product-walk")).prewarmProductWalks());
		if (brands) await warmBrands([]);
	})();
	running.add(chain);
	void chain.finally(() => running.delete(chain));
}

/** For tests: resolves when every chain started so far has run to its end. */
export async function __bootWarmupsSettled(): Promise<void> {
	await Promise.all([...running]);
}
