import { getLocaleConfigByLocale } from "@/config/locale";
import { SitemapProductsDocument } from "@/gql/graphql";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { executePublicGraphQL } from "@/lib/graphql";
import { indexableMarkets } from "@/lib/market-state";
import { isSourceLocale, resolveExactLocaleProduct } from "@/lib/saleor/exact-locale";
import { logUpstreamError, upstreamError } from "@/lib/saleor/resource-outcome";
import { PAGE_SIZE, REVALIDATE_SECONDS, sitemapTag, visitConnection } from "@/lib/seo/catalogue-walk";
import { peekSnapshot, readSnapshot, shareIndexCount, warmSnapshot } from "@/lib/seo/sitemap-snapshot";

/**
 * The product walk behind the sitemap's product shards, and the snapshot it is kept in.
 *
 * Its own module so that `instrumentation.ts` can warm it at boot without loading the whole sitemap.
 * Why the result is kept in the process and not in Next's data cache: `sitemap-snapshot.ts`.
 */

export interface ProductEntry {
	slug: string;
	updatedAt: string | null;
}

const snapshotKey = (channel: string, locale: string): string => `${channel}\u0000${locale}`;

/**
 * Every product URL in one channel, in the market's OWN spelling — from the snapshot, or built once.
 *
 * Slovakia reads the base row, so its URL is `Product.slug` and the query stays two fields.
 * A foreign market's URL is the translated slug CFM allocates, and the product only exists
 * there when the exact-locale boundary accepts it — the same boundary the PDP, the listing
 * and the offers use. Anything it refuses is dropped here rather than published as a URL that
 * answers with the not-found body.
 *
 * Throws when the catalogue cannot be read in full and nothing complete is kept: an error, never
 * a short list. One walk per channel and language at a time, in this process — a second caller,
 * a crawler asking while the deploy's own check is still waiting, joins the walk already running.
 */
export function fetchProductSlugs(channel: string, locale: string): Promise<ProductEntry[]> {
	return readSnapshot(snapshotKey(channel, locale), channel, () => walkProductSlugs(channel, locale));
}

/** Always prefer the list the shards will serve. Only cold indexes need the count query. */
export async function planProductCount(
	channel: string,
	locale: string,
	count: () => Promise<number>,
): Promise<number> {
	const key = snapshotKey(channel, locale);
	const kept = peekSnapshot(key, channel, () => walkProductSlugs(channel, locale));
	return kept ? kept.length : shareIndexCount(key, channel, count);
}

/**
 * Have every live market's list built before the first crawler asks.
 *
 * Two walks at a time (`MAX_BACKGROUND_BUILDS`), the default market first, so a restart costs Saleor
 * about a minute of two connections instead of twelve at once when the deploy's check and the crawlers
 * arrive together. Never rejects: a market that could not be built is built by the request that needs it.
 */
export async function prewarmProductWalks(): Promise<void> {
	const started = Date.now();
	const markets = indexableMarkets().filter((market) => CHANNEL_MAP[market]);
	const results = await Promise.all(
		markets.map((market) => {
			const { saleorSlug: channel, locale } = CHANNEL_MAP[market]!;
			return warmSnapshot(snapshotKey(channel, locale), channel, () => walkProductSlugs(channel, locale));
		}),
	);
	const built = results.filter(Boolean).length;
	console.log(
		`[sitemap] warm-up: ${built} of ${markets.length} product lists built in ${Math.round(
			(Date.now() - started) / 1000,
		)} s`,
	);
}

async function walkProductSlugs(channel: string, locale: string): Promise<ProductEntry[]> {
	const localized = !isSourceLocale(locale);
	// One translated page can weigh a megabyte. Retain only the URL and date
	// across requests, and publish nothing unless the entire walk completes.
	const entries: ProductEntry[] = [];
	const total = await visitConnection(
		`${channel}: product`,
		(after) => fetchProductPage(channel, locale, after),
		(node) => appendEntry(entries, node, localized ? locale : null),
	);
	const dropped = total - entries.length;
	if (localized && dropped > 0) {
		console.log(
			`[sitemap] ${channel}: ${dropped} of ${total} products are not translated for ${
				getLocaleConfigByLocale(locale).graphqlLanguageCode
			}`,
		);
	}
	return entries;
}

type ProductNode = NonNullable<Awaited<ReturnType<typeof fetchProductPage>>>["edges"][number]["node"];

/**
 * One page of a channel's product walk.
 *
 * The WALK reads past Next's data cache (`no-store`): its result is kept whole by the snapshot, and a
 * foreign market's page is 0.5 to 1 MB, which the memory-only fetch cache held in the LRU every page
 * render shares. The INDEX's sample and fallback page share a deadline and keep the tag and the hour:
 * they are read only while no snapshot exists, and `/api/revalidate` can still expire them.
 */
export async function fetchProductPage(
	channel: string,
	locale: string,
	after: string | null,
	probe?: { readonly first: number; readonly signal: AbortSignal },
) {
	const localized = !isSourceLocale(locale);
	const lang = getLocaleConfigByLocale(locale).graphqlLanguageCode;
	const result = await executePublicGraphQL(SitemapProductsDocument, {
		variables: { channel, first: probe?.first ?? PAGE_SIZE, after, lang, localized },
		patient: true,
		...(probe
			? { revalidate: REVALIDATE_SECONDS, tags: [sitemapTag(channel)], retry: false, signal: probe.signal }
			: { cache: "no-store" as const }),
	});
	if (!result.ok) {
		logUpstreamError("sitemap-products", upstreamError(result), {
			channel,
			after: after ?? "start",
		});
		return null;
	}
	return result.data.products ?? null;
}

/** The domestic walk needs no translated fields. Probes and full walks use the same test abroad. */
function appendEntry(entries: ProductEntry[], node: ProductNode, locale: string | null) {
	const slug = locale === null ? node.slug : resolveExactLocaleProduct(node, locale)?.slug;
	if (slug) entries.push({ slug, updatedAt: node.updatedAt ?? null });
}

/** The products the exact-locale boundary accepts in this language, at their translated slug. */
export function localizedEntries(nodes: readonly ProductNode[], locale: string): ProductEntry[] {
	const entries: ProductEntry[] = [];
	for (const node of nodes) appendEntry(entries, node, locale);
	return entries;
}
