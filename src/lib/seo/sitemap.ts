import { type MetadataRoute } from "next";
import {
	fetchStockedCategorySlugs,
	PAGE_SIZE,
	REVALIDATE_SECONDS,
	sitemapTag,
} from "@/lib/seo/catalogue-walk";
import {
	fetchProductPage,
	fetchProductSlugs,
	localizedEntries,
	planProductCount,
} from "@/lib/seo/product-walk";

export { sitemapTag };
import { categoryUrlFor } from "@/config/category-routes";
import { TYRE_SHELF_SLUG } from "@/config/tyre-shelves";
import { stockedBrandSlugs } from "@/lib/brands/catalog";
import { indexableTyrePagePaths } from "@/lib/tyre-size/size-page-route";
import { ensureFreshLiveCategories } from "@/lib/live-categories";
import { getBaseUrl } from "@/lib/seo/config";
import { CHANNEL_MAP, localizeMarketPath } from "@/lib/channel-map";
import { indexableMarkets } from "@/lib/market-state";
import { marketHasRoute, ROUTE_POLICY } from "@/lib/route-policy";
import { cmsRouteAvailable } from "@/lib/cms/availability";
import { marketWith, reviewsState } from "@/lib/reviews/settings";
import { indexabilityOf } from "@/lib/catalog-content/publication";
import { canonicalCatalogPath } from "@/lib/catalog-content/category-aliases";
import { catalogRedirectTarget } from "@/lib/catalog-content/redirects";
import { catalogLanguageForMarket, loadCatalogView } from "@/lib/catalog-content/resolve";
import { executePublicGraphQL } from "@/lib/graphql";
import { logUpstreamError, upstreamError } from "@/lib/saleor/resource-outcome";
import { SitemapProductCountDocument } from "@/gql/graphql";
import { isSourceLocale } from "@/lib/saleor/exact-locale";

/**
 * ## A sitemap index and shards, not one file (COMMERCE-2 M5)
 *
 * This lived in `src/app/sitemap.ts` and produced one `/sitemap.xml` holding every URL of
 * every live market. One file may carry at most 50 000 URLs and 50 MB, and Slovakia alone
 * holds 11 085 today; the fifth market with a full catalogue would have crossed the limit,
 * and Google ignores a sitemap over it entirely.
 *
 * So `/sitemap.xml` (`app/sitemap.xml/route.ts`) is now an index, and each live market gets
 * shards by kind at `/sitemaps/{market}-{kind}-{part}.xml` (`app/sitemaps/[file]/route.ts`):
 *
 *   pages      the market home, the listing, stocked categories, static and CMS routes
 *   products   every published product, 40 000 to a file
 *   vehicles   the indexable CFM vehicle pages, 40 000 to a file
 *
 * 40 000, not 50 000: the limit is Google's, the reserve is ours — a shard read while the
 * catalogue grows must not tip over it. Counts come from what is actually indexable, never
 * from 9 157 × 12.
 *
 * Everything below — what is listed, the whole-catalogue-or-an-error walk, the language of
 * the vehicle pages — is unchanged. Only the packaging moved.
 */

/**
 * The sitemap used to advertise 32 URLs: eleven market homepages, their
 * /products, and the Slovak legal pages. Zero of the 453 products and zero
 * categories — and eleven of those markets had an empty catalogue, verified
 * against the API rather than assumed.
 *
 * A sitemap is a list of preferred canonical URLs, and empty storefronts are
 * thin content, so it then listed only `sk`. That hardcoded "sk is the only
 * stocked market", which is about to stop being true: the market list now comes
 * from `indexableMarkets()`, so a market is advertised exactly when it is live AND cleared
 * for indexing — never merely routable.
 */

/**
 * The static, indexable routes a given market actually has.
 *
 * This used to be `SK_LEGAL_MARKET` plus a hand-written `SK_ONLY_PATHS`, with a comment
 * explaining that those routes "call notFound() for any other channel". That stopped
 * being true: seven of the eight now exist in all twelve markets with approved copy, so
 * the table said `sk` while the application said otherwise, and the disagreement would
 * have shipped straight into the first foreign launch as eleven sitemaps missing their
 * legal pages.
 *
 * `route-policy.ts` is the same table the proxy 404s on, the footer links from and
 * hreflang annotates, so deriving from it is what keeps the four in step. `indexable`
 * is honoured too — `/search`, `/cart` and the garage are routes but not sitemap
 * entries.
 *
 * `/o-nas` and `/poradna` follow along on their own: they are `cms` routes and
 * `route-policy` lists them for `sk` alone until Payload holds a translated document,
 * which is the one place that decision is recorded.
 *
 * Sub-routes are deliberately NOT derived. `MARKET_ROOT_SEGMENTS` only knows the first
 * segment, so `/odstupenie-od-zmluvy/vzorovy-formular` has to be named; it is listed
 * against its parent so it can never outlive it.
 */
const STATIC_SUBROUTES: Readonly<Record<string, readonly string[]>> = {
	"odstupenie-od-zmluvy": ["/odstupenie-od-zmluvy/vzorovy-formular"],
};

/** The pages of ratings also follow their switches in the CMS, by the same reads as the pages themselves. */
const REVIEW_PAGES: Readonly<Record<string, (channel: string) => Promise<boolean>>> = {
	"hodnotenie-obchodu": async (channel) => Boolean(await marketWith(channel, "shop")),
	"ako-overujeme-hodnotenia": async (channel) => (await reviewsState(channel)).state === "on",
};

/**
 * Exported for the test, which used to keep its own copy of this logic. A mirror can
 * agree with a stale version of the thing it mirrors, which is how the CMS-availability
 * step was added without a single test noticing.
 */
export async function staticPathsFor(market: string): Promise<readonly string[]> {
	const paths: string[] = [];
	const channel = CHANNEL_MAP[market]?.saleorSlug;
	for (const policy of ROUTE_POLICY) {
		if (policy.kind !== "static" && policy.kind !== "cms") continue;
		if (!policy.indexable) continue;
		if (!marketHasRoute(market, policy.segment)) continue;
		// A CMS route needs the second half too. Supporting `/o-nas` says nothing about
		// whether a document is published for this market, or whether the one that is
		// published carries a body for it — and a sitemap entry for either is an
		// invitation to crawl a 404. This is the same cached read the page and the
		// navigation perform, tagged `cms:page:<slug>`, so an unpublish reaches all
		// three at once.
		if (policy.kind === "cms") {
			if (!channel || !(await cmsRouteAvailable(channel, policy.segment))) continue;
		}
		if (policy.segment in REVIEW_PAGES && !(channel && (await REVIEW_PAGES[policy.segment]!(channel))))
			continue;
		paths.push(`/${policy.segment}`);
		paths.push(...(STATIC_SUBROUTES[policy.segment] ?? []));
	}
	return paths;
}

/**
 * Most URLs one shard may carry. Google's hard limit is 50 000 URLs and 50 MB uncompressed;
 * a product entry serializes to about 250 bytes, so 40 000 is ~10 MB and well inside both.
 */
export const MAX_URLS_PER_SITEMAP = 40_000;

/**
 * The CFM vehicle pages — `/sk/stresne-nosice/bmw/x3/g01` and its 1 473 siblings.
 *
 * Three gates, and none of them is a re-implementation. The page decides whether it may
 * be indexed in `indexabilityOf`, and the sitemap asks that same function, because a
 * sitemap that computes indexability its own way is a second opinion waiting to disagree
 * with the `robots` tag on the page it advertises.
 *
 * `indexabilityOf` requires `state === "published"`, an explicit `indexable: true`, AND
 * editorial text. That last one is why the one page CFM deliberately held back cannot
 * arrive here: `/stresne-nosice/lynk-co/01` is `indexable: true` like all 1 475 — the
 * flag was never the gate — but it is `draft` and it has no text, so it fails twice.
 *
 * ## Why a missing snapshot yields nothing rather than throwing
 *
 * Unlike the Saleor walk above, which throws so a half-read catalogue can never look
 * complete, an absent snapshot is not a truncation: with no snapshot the routes do not
 * render either, so listing zero vehicle pages is an accurate description of what this
 * deployment serves. Throwing would take the whole sitemap — products included — down
 * with a feature that is simply switched off.
 *
 * ## Which language, and why that is no longer the index gate
 *
 * Each market reads its OWN language's artifact — `de-DE` reads `de`, never `sk`. The
 * loader refuses a snapshot whose declared language is not the one asked for, so a
 * misconfiguration yields no pages rather than Slovak prose under a German market.
 *
 * CFM said plainly that nine published translations are not permission to index them.
 * That permission is not decided here and never was: this function only ever runs for a
 * LIVE market cleared for indexing, because `sitemap()` iterates `indexableMarkets()`. A market stays `preview`
 * until someone lists it — reachable, `noindex, nofollow` from the proxy, absent from the
 * sitemap and from every hreflang cluster. So a translated catalogue can be loaded,
 * served and checked on production long before a crawler is told about it, which is
 * exactly the order CFM asked for.
 */
async function catalogEntriesFor(market: string): Promise<MetadataRoute.Sitemap> {
	const language = catalogLanguageForMarket(market);
	if (!language) return [];

	const view = await loadCatalogView(language, market);
	if (!view.ready) return [];

	const base = getBaseUrl();
	const entries: MetadataRoute.Sitemap = [];
	for (const node of view.tree.byUrlPath.values()) {
		if (!node.page || !indexabilityOf(node.page).indexable) continue;
		// A retired page is a 301, not a URL. The fitment tree can name a node whose page CFM has
		// since retired (2026-10-01: Subaru Legacy BP came back with Thule's data while its page still
		// redirects to BH); listing the path would advertise an address that answers with a redirect.
		if (catalogRedirectTarget(market, node.page.urlPath)) continue;
		entries.push({
			// `urlPath` is language-agnostic and already absolute: `/stresne-nosice/bmw`, spelled as the market
			// serves it (a page abroad under the Slovak root is served under the market's root).
			url: `${base}/${market}${canonicalCatalogPath(market, node.page.urlPath)}`,
			// No `lastModified`: the snapshot carries one timestamp for the whole export,
			// so using it would mark all 1 474 as changed together every time CFM
			// re-exports anything. Same reasoning as the category entries above.
			changeFrequency: "monthly",
			priority: 0.5,
		});
	}
	return entries;
}

/**
 * `/znacky` and one page for each maker this channel sells (`/znacky/thule`).
 *
 * The navigation links the index from every page, the index links every maker, and the sitemap listed
 * none of them until 2026-11-07 (`znacky` is a `catalogue` route, which `staticPathsFor` does not read).
 * The rule is the navigation's own (`visibleNavLinks`): a market whose channel sells no maker has no
 * brand pages worth naming, and only an authoritative answer decides that.
 *
 * ## A fault leaves the brand pages out of this answer and never fails the shard
 *
 * The same shard carries the home page and the categories, the deploy gate reads every shard whole and a
 * crawler does too, so a maker list that cannot be counted at that moment (a cold start, a busy Saleor)
 * must not cost them a 5xx. The shard is simply shorter for as long as the fault lasts. The IndexNow
 * `changes` run does not read that as "these pages are gone": it calls a URL gone only after two looks.
 *
 * Sorted by slug: Saleor's order of the makers is the order of its attribute values, which an editor can
 * change, and a shard that reorders itself says nothing about the pages.
 */
async function brandPathsFor(channel: string): Promise<readonly string[]> {
	let stocked: ReadonlySet<string>;
	try {
		stocked = await stockedBrandSlugs(channel);
	} catch (error) {
		console.warn(
			`[sitemap] brand pages left out of the pages shard of ${channel}: ${
				error instanceof Error ? error.message : String(error)
			}`,
		);
		return [];
	}
	if (stocked.size === 0) return [];
	return ["/znacky", ...[...stocked].sort().map((slug) => `/znacky/${slug}`)];
}

/**
 * The snow-chain shelf's tyre-size and rim pages this market may be indexed for
 * (`/snehove-retaze/r16`, `/snehove-retaze/205-60-r16`): the sizes the sealed list holds for at least two products
 * the channel sells. The same rule as the pages' own `robots` (`isTyrePageIndexable`), read from the same function.
 *
 * A fault leaves them out of this answer and never fails the shard, for the reason the brand pages give above: the
 * shard carries the home page and the categories too.
 */
async function tyrePagePathsFor(market: string): Promise<readonly string[]> {
	try {
		return await indexableTyrePagePaths(market);
	} catch (error) {
		console.warn(
			`[sitemap] tyre-size pages left out of the pages shard of ${market}: ${
				error instanceof Error ? error.message : String(error)
			}`,
		);
		return [];
	}
}

/**
 * One market's navigational pages: home, listing, stocked categories, the makers, static and CMS routes.
 *
 * No `lastModified` on these. It is a claim about when the content last changed, and the
 * only timestamp available here is the moment this file ran — which would mark every URL as
 * freshly modified on every request, including the ones nobody has touched in months.
 * Google treats a lastmod it finds unreliable as noise for the whole site, so omitting it is
 * strictly better than asserting the build time. Products keep theirs because Saleor gives
 * a real one.
 */
async function pageEntriesFor(market: string): Promise<MetadataRoute.Sitemap> {
	const base = getBaseUrl();
	const channel = CHANNEL_MAP[market].saleorSlug;

	// `categoryUrlFor` below answers from the live category list. A shard built from a set a minute
	// stale would list a brand-new category under `/categories/…`, and the shard is cached.
	await ensureFreshLiveCategories({ waitMs: 1_500 });

	const entries: MetadataRoute.Sitemap = [
		{ url: `${base}/${market}`, changeFrequency: "daily", priority: 1.0 },
		{ url: `${base}/${market}/products`, changeFrequency: "daily", priority: 0.8 },
	];

	const stocked = await fetchStockedCategorySlugs(channel, CHANNEL_MAP[market].locale);
	for (const slug of stocked) {
		entries.push({
			// The market's canonical spelling: `/cz/stresni-nosice`, never the Slovak root abroad.
			url: `${base}/${market}${categoryUrlFor(market, slug)}`,
			changeFrequency: "weekly",
			priority: 0.7,
		});
	}

	// The snow-chain shelf's pages by tyre size and by rim, only where the shelf itself is a page.
	if (stocked.includes(TYRE_SHELF_SLUG)) {
		for (const path of await tyrePagePathsFor(market)) {
			entries.push({
				url: `${base}/${market}${path}`,
				changeFrequency: "weekly",
				priority: 0.5,
			});
		}
	}

	// The makers and the static routes under the market's own words (`ROUTE_WORDS`): `/de/marken/thule`,
	// `/de/versand-und-zahlung`. The directory names abroad redirect, and a sitemap lists no redirects.
	for (const path of await brandPathsFor(channel)) {
		entries.push({
			url: `${base}/${market}${localizeMarketPath(market, path)}`,
			changeFrequency: "weekly",
			priority: 0.5,
		});
	}

	// Whatever static and CMS routes this market actually has, per route-policy.
	for (const path of await staticPathsFor(market)) {
		entries.push({
			url: `${base}/${market}${localizeMarketPath(market, path)}`,
			changeFrequency: "monthly",
			priority: 0.3,
		});
	}

	return entries;
}

/**
 * One market's products, in the order Saleor returns them. Throws if truncated.
 *
 * Not re-sorted here: Saleor's order is deterministic for the same catalogue, the shards of
 * one walk come from one cached answer, and a locale collation would only disagree with it.
 */
async function productEntriesFor(market: string): Promise<MetadataRoute.Sitemap> {
	const base = getBaseUrl();
	const channel = CHANNEL_MAP[market].saleorSlug;
	const products = await fetchProductSlugs(channel, CHANNEL_MAP[market].locale);

	return products.map((product) => ({
		// Root-level product URL. /{market}/products/{slug} has 308'd here since
		// 62657e7 and the canonical points at this form.
		url: `${base}/${market}/${product.slug}`,
		// Saleor's own timestamp, or nothing — never the build time.
		...(product.updatedAt ? { lastModified: new Date(product.updatedAt) } : {}),
		changeFrequency: "weekly" as const,
		priority: 0.6,
	}));
}

/**
 * How many products the channel publishes — one round trip, query cost 1.
 *
 * `null` when Saleor could not answer. The caller falls back to the exact walk rather than
 * guessing: an index built on a failed count is worse than a slow one.
 */
async function fetchProductCount(channel: string): Promise<number | null> {
	const result = await executePublicGraphQL(SitemapProductCountDocument, {
		variables: { channel },
		revalidate: REVALIDATE_SECONDS,
		tags: [sitemapTag(channel)],
		patient: true,
	});
	if (!result.ok) {
		logUpstreamError("sitemap-product-count", upstreamError(result), { channel });
		return null;
	}
	return result.data.products?.totalCount ?? null;
}

/**
 * The product shards of one market, planned WITHOUT materialising a single product URL.
 *
 * The index needs a shard count. Deriving it from `entriesOf` walked the whole catalogue —
 * 92 pages per market, each page carrying every product's translation, category, attributes
 * and variants, because that is what the exact-locale boundary reads. Twelve markets of that
 * is 74 seconds, and none of it is cached: a page of that payload is over Next's 2 MB Data
 * Cache limit, so `revalidate` stores nothing and every request walks again. Measured
 * 2026-09-22 on the live catalogue — three consecutive fetches of one shard, 18.5 s each.
 *
 * `totalCount` answers the same question in one round trip. Abroad it is an UPPER BOUND:
 * `resolveExactLocaleProduct` drops a product whose translation is incomplete, so the real
 * entry count can be lower. That matters only if the over-count crosses a shard boundary and
 * invents a shard with nothing in it — `sitemapShardEntries` would 404 a URL the index
 * advertises. So the cheap number is trusted only while it fits in ONE shard, which is the
 * case for every market today (9,157 against a 40,000 limit); anything larger falls back to
 * the exact walk, where the count is the truth rather than a bound.
 */
async function productShardPlan(market: string): Promise<SitemapShard[]> {
	const { saleorSlug: channel, locale } = CHANNEL_MAP[market];
	const count = await planProductCount(channel, locale, async () => {
		const total = await fetchProductCount(channel);
		if (total !== null && total <= MAX_URLS_PER_SITEMAP && (await countIsExact(channel, locale, total))) {
			return total;
		}
		return (await fetchProductSlugs(channel, locale)).length;
	});
	return planShards(market, "products", count);
}

/**
 * Whether a one-shard count may plan the shard — which comes down to one question, because a
 * single shard exists exactly when it has one entry: will the shard have one?
 *
 * In Slovakia every counted product is an entry (base rows, no boundary). Abroad a product is an
 * entry only when the exact-locale boundary accepts its translation, so a positive count alone
 * could advertise `at-products-1.xml` while every product failed the boundary — and the shard,
 * which reads the real entries, would answer 404 to the URL the index had just named (Codex
 * review, 2026-09-27; not seen on production, where all eleven foreign markets carry 9 157 of
 * 9 157). So abroad the first page must show one accepted product; if it does not, the exact walk
 * decides. The first page is read through the data cache (`cached`), tagged with the channel.
 */
// Usually the first product qualifies. Only ask for the original full page if the
// sample is inconclusive, with the same deadline for BOTH reads together.
const INDEX_SAMPLE_SIZE = 5;
const FIRST_PAGE_DEADLINE_MS = 5_000;

async function countIsExact(channel: string, locale: string, total: number): Promise<boolean> {
	if (total === 0 || isSourceLocale(locale)) return true;
	const signal = AbortSignal.timeout(FIRST_PAGE_DEADLINE_MS);
	for (const first of [INDEX_SAMPLE_SIZE, PAGE_SIZE]) {
		const page = await fetchProductPage(channel, locale, null, { first, signal });
		// Keep the count on failure. A walk would retry the failed read with a full retry ladder.
		if (!page) return true;
		if (
			localizedEntries(
				page.edges.map((edge) => edge.node),
				locale,
			).length > 0
		)
			return true;
		if (!page.pageInfo.hasNextPage) return false;
	}
	return false;
}

export type SitemapShardKind = "pages" | "products" | "vehicles";

/**
 * The `pages` shard of a market is always exactly one shard, so the index plans it without reading it.
 *
 * The index has to NAME the shards, and the number of `pages` shards is not a question: the shard always holds
 * the market's home and its listing, so it is never empty, and it holds a few hundred URLs at the most (the
 * stocked categories, the tyre-size and rim pages, the makers, the static routes), so it can never come near
 * `MAX_URLS_PER_SITEMAP`. Counting it nevertheless meant building it for the index: per market the category list
 * (a product probe per category), the makers' counts (a COUNT per maker in Saleor), the snow-chain shelf's codes
 * and the CMS routes, twelve markets at once, on a process that has just started and whose Saleor slots the
 * boot warm-up already holds. After 2 161 more sets that took 52 s (2026-11-18) and the deploy's 25 s check
 * failed three times. The shard itself still does that work, once, when somebody fetches it.
 *
 * The `urls` of such a shard is therefore not a count of entries and nothing may read it as one (the index
 * renders `<loc>` only). A fault in what the shard reads shows on the shard, which answers 5xx, instead of on the
 * index: a crawler that gets the index and then a failing shard keeps the shard it had, as it does for any shard.
 */
const PAGES_SHARD_PLANNED_URLS = 1;

const SHARD_KINDS: readonly SitemapShardKind[] = ["pages", "products", "vehicles"];

function entriesOf(market: string, kind: SitemapShardKind): Promise<MetadataRoute.Sitemap> {
	switch (kind) {
		case "pages":
			return pageEntriesFor(market);
		case "products":
			return productEntriesFor(market);
		case "vehicles":
			return catalogEntriesFor(market);
	}
}

export interface SitemapShard {
	/** `sk-products-1` — served at `/sitemaps/sk-products-1.xml`. */
	readonly id: string;
	readonly market: string;
	readonly kind: SitemapShardKind;
	/** 1-based. */
	readonly part: number;
	readonly urls: number;
}

/** Split one market's entries of one kind into shards of at most `MAX_URLS_PER_SITEMAP`. */
export function planShards(market: string, kind: SitemapShardKind, count: number): SitemapShard[] {
	const shards: SitemapShard[] = [];
	for (let part = 1; (part - 1) * MAX_URLS_PER_SITEMAP < count; part++) {
		shards.push({
			id: `${market}-${kind}-${part}`,
			market,
			kind,
			part,
			urls: Math.min(MAX_URLS_PER_SITEMAP, count - (part - 1) * MAX_URLS_PER_SITEMAP),
		});
	}
	return shards;
}

/**
 * Every shard of every LIVE market, in `CHANNEL_MAP` order. An empty kind has no shard: an
 * index entry for an empty file is an invitation to fetch nothing.
 *
 * Throws if any market's catalogue could not be read in full — the index must not list a
 * product shard computed from a truncated walk. See `sitemap()` below for why an error is
 * the safer answer.
 */
export async function sitemapShards(): Promise<SitemapShard[]> {
	const perMarket = await Promise.all(
		indexableMarkets().map(async (market) => {
			// `pages` is planned without reading anything, see `PAGES_SHARD_PLANNED_URLS`. `vehicles` is
			// cheap to enumerate — the local catalogue snapshot, measured at 0.3 s per market. `products`
			// is not, and is planned from a count instead; see `productShardPlan`.
			const [pages, products, vehicles] = await Promise.all([
				Promise.resolve(planShards(market, "pages", PAGES_SHARD_PLANNED_URLS)),
				productShardPlan(market),
				entriesOf(market, "vehicles").then((entries) => planShards(market, "vehicles", entries.length)),
			]);
			return [...pages, ...products, ...vehicles];
		}),
	);
	return perMarket.flat();
}

const SHARD_ID = /^([a-z]{2})-(pages|products|vehicles)-([1-9][0-9]*)$/;

/**
 * The entries of one shard, or `null` when no such shard exists — an unknown id, a market
 * that is not live, or a part past the end. `null` is a 404, never an empty 200.
 */
export async function sitemapShardEntries(id: string): Promise<MetadataRoute.Sitemap | null> {
	const match = SHARD_ID.exec(id);
	if (!match) return null;
	const [, market, kind, partText] = match as unknown as [string, string, SitemapShardKind, string];
	if (!indexableMarkets().includes(market)) return null;

	const part = Number(partText);
	const entries = await entriesOf(market, kind);
	const slice = entries.slice((part - 1) * MAX_URLS_PER_SITEMAP, part * MAX_URLS_PER_SITEMAP);
	return slice.length > 0 ? slice : null;
}

const escapeXml = (value: string): string =>
	value.replace(/[&<>"']/g, (char) =>
		char === "&"
			? "&amp;"
			: char === "<"
				? "&lt;"
				: char === ">"
					? "&gt;"
					: char === '"'
						? "&quot;"
						: "&apos;",
	);

/**
 * A `<urlset>`, in exactly the shape Next's metadata route wrote it, so moving the Slovak
 * entries into shards changes the packaging and not a byte of an entry. Escaped, which Next
 * did not do; no URL listed today contains a character that changes.
 */
export function renderUrlset(entries: MetadataRoute.Sitemap): string {
	let content = '<?xml version="1.0" encoding="UTF-8"?>\n';
	content += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
	for (const entry of entries) {
		content += "<url>\n";
		content += `<loc>${escapeXml(entry.url)}</loc>\n`;
		if (entry.lastModified) {
			const date = entry.lastModified instanceof Date ? entry.lastModified.toISOString() : entry.lastModified;
			content += `<lastmod>${escapeXml(String(date))}</lastmod>\n`;
		}
		if (entry.changeFrequency) content += `<changefreq>${entry.changeFrequency}</changefreq>\n`;
		if (typeof entry.priority === "number") content += `<priority>${entry.priority}</priority>\n`;
		content += "</url>\n";
	}
	content += "</urlset>\n";
	return content;
}

/** The `<sitemapindex>` naming each shard by its absolute URL. */
export function renderSitemapIndex(shards: readonly SitemapShard[]): string {
	const base = getBaseUrl();
	let content = '<?xml version="1.0" encoding="UTF-8"?>\n';
	content += '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
	for (const shard of shards) {
		content += `<sitemap>\n<loc>${escapeXml(`${base}/sitemaps/${shard.id}.xml`)}</loc>\n</sitemap>\n`;
	}
	content += "</sitemapindex>\n";
	return content;
}

/**
 * The sitemap covers every LIVE market — see `src/lib/market-state.ts`.
 *
 * It used to hardcode `sk`, which was true and is about to stop being true. A
 * market appears here the moment it goes live and not before, so a preview
 * market is never advertised to a crawler.
 *
 * On failure this now throws rather than serving what it managed to collect.
 * That is deliberate and it reverses the previous comment. Google keeps the last
 * successfully fetched sitemap when a fetch errors, and reports the error in
 * Search Console; a 200 carrying a short list is accepted as the truth and reads
 * as "the missing URLs are gone". A visible 500 for one hour is recoverable, a
 * silent deindexing signal is not.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
	// The union of every shard: the same URLs the single file used to list. The routes
	// serve it in shards; this is what the tests and the checks compare against.
	const perMarket = await Promise.all(
		indexableMarkets().map(async (market) =>
			(await Promise.all(SHARD_KINDS.map((kind) => entriesOf(market, kind)))).flat(),
		),
	);
	return perMarket.flat();
}
