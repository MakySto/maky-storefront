import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { type ProductFilterInput, RatedCategoryProductsDocument } from "@/gql/graphql";
import { answered, faultedDecoration, type CachedRead } from "@/lib/cache-fault";
import { type MarketCode } from "@/lib/cms/markets";
import { executePublicGraphQL } from "@/lib/graphql";
import { withinDeadline } from "@/ui/components/fitment/within-deadline";
import { readPublicRated } from "./client";
import { type PublicRated } from "./contract/types.generated";
import { type ReviewsCopy } from "./copy";
import { reviewsMarket } from "./markets";
import { reviewsState } from "./settings";
import { NUMBERS_LIFE, REVIEW_NUMBERS_TAG, reviewOrderTag } from "./tags";

/**
 * "Best rated" and "4 stars and more" over a whole category. Saleor cannot order or filter by a number it
 * does not hold, so the CMS sends every rated product of the market in order (`public/rated`) and Saleor says
 * which of them the listing holds under its other filters. `lib/listing/rated-listing.ts` makes pages of it.
 */
export type RatedProduct = PublicRated["items"][number];

/** A listing waits this long for the list. A read that comes later is in the cache for the next visitor. */
const WAIT_MS = 1_000;
/** The most products Saleor returns in one page. */
const CHUNK = 100;
/** The CMS offers no order past 2 000 rated products, so there are at most twenty pages: these many at once. */
const AT_ONCE = 4;
/** And all of them together get this long. The pages that did arrive are in the cache for the next visitor. */
const MATCH_MS = 2_500;

/** The whole order, or why there is none: switched off, or more products than the CMS puts in order. */
type Rated = readonly RatedProduct[] | "off" | "too-many";

async function readRated(market: MarketCode): Promise<CachedRead<Rated>> {
	"use cache";
	cacheLife(NUMBERS_LIFE);
	cacheTag(REVIEW_NUMBERS_TAG, reviewOrderTag(market));
	let order = await wholeOrder(market);
	if (order === "moved") order = await wholeOrder(market);
	return order === "moved" || order === "unavailable"
		? faultedDecoration("[reviews] rated products unavailable")
		: answered(order);
}

/**
 * Every page of one order. A vote that comes while they are read makes another order, and pages of two orders are
 * never put together: "moved", and the caller starts once more from the first page.
 */
async function wholeOrder(market: MarketCode): Promise<Rated | "moved" | "unavailable"> {
	const items: RatedProduct[] = [];
	let first: PublicRated | null = null;
	let cursor: string | null = null;
	do {
		const answer = await readPublicRated(market, cursor);
		if (answer.status !== "ok") {
			return answer.status === "rejected" && answer.code === "VERSION_CONFLICT" ? "moved" : "unavailable";
		}
		const page: PublicRated = answer.value;
		if (page.state !== "complete") return page.state;
		first ??= page;
		if (page.revision !== first.revision || page.items.length === 0) break;
		items.push(...page.items);
		cursor = page.next;
	} while (cursor && items.length < first.total);
	return first && items.length === first.total ? items : "moved";
}

export interface RatedOrder {
	readonly copy: ReviewsCopy["listing"];
	/** `null` when the CMS did not say in time, or when it has more of them than a page can be ordered by. */
	readonly items: readonly RatedProduct[] | null;
}

/** `null` where ordering by ratings is switched off: nothing on the page may hint at it. */
export async function ratedOrder(channel: string): Promise<RatedOrder | null> {
	const market = reviewsMarket(channel);
	if (!market) return null;
	const read = async (): Promise<readonly RatedProduct[] | "off" | null> => {
		const state = await reviewsState(channel);
		if (state.state === "unavailable") return null;
		if (state.state === "off" || !state.capabilities.sorting) return "off";
		const rated = await readRated(market.code);
		if (!rated.ok || rated.value === "too-many") return null;
		return rated.value;
	};
	const items = await withinDeadline(read(), WAIT_MS).catch(() => null);
	return items === "off" ? null : { copy: market.copy.listing, items: items ?? null };
}

/** "4 and more" asks the exact mean, never the rounded one: 3.96 is shown as 4,0 and stays out. */
export const atLeast = (stars: number, items: readonly RatedProduct[]): RatedProduct[] =>
	items.filter(
		({ stars1to5 }) => stars1to5.reduce((sum, votes, index) => sum + votes * (index + 1 - stars), 0) >= 0,
	);

export interface RatedMatches {
	/** The best first. Only products of a single variant: a card of several shows no rating to order by. */
	readonly ranked: readonly string[];
	readonly totals: { readonly all: number; readonly main: number; readonly accessories: number };
}

/** Which of the rated products this listing holds under its other filters. `null` = not all of it was read in time. */
export async function matchRated(
	category: { readonly slug: string; readonly channel: string },
	items: readonly RatedProduct[],
	filters: {
		readonly all: ProductFilterInput | undefined;
		readonly main: ProductFilterInput | undefined;
		readonly accessories: ProductFilterInput | undefined;
	},
): Promise<RatedMatches | null> {
	const narrowed = filters.all?.ids ? new Set(filters.all.ids) : null;
	const wanted = items.filter(({ product }) => !narrowed || narrowed.has(product));
	const products = [...new Set(wanted.map(({ product }) => product))];
	const pages = Math.ceil(products.length / CHUNK);
	const read = async (index: number) => {
		const answer = await executePublicGraphQL(RatedCategoryProductsDocument, {
			variables: {
				...category,
				ratedFilter: { ...filters.all, ids: products.slice(index * CHUNK, (index + 1) * CHUNK) },
				allFilter: filters.all ?? null,
				mainFilter: filters.main ?? null,
				accessoriesFilter: filters.accessories ?? null,
				withTotals: index === 0,
			},
			revalidate: 300,
		});
		return (answer.ok && answer.data.category) || null;
	};
	const answers: Array<Awaited<ReturnType<typeof read>>> = [];
	let next = 0;
	// Stops at the first page that failed and when nobody waits any more: the rest would answer no one.
	let over = false;
	const worker = async () => {
		while (!over && next < pages) {
			const index = next++;
			const found = await read(index);
			answers[index] = found;
			if (!found?.rated) over = true;
		}
	};
	await withinDeadline(Promise.all(Array.from({ length: AT_ONCE }, worker)), MATCH_MS).catch(() => undefined);
	over = true;

	const variantOf = new Map<string, string>();
	let totals: RatedMatches["totals"] = { all: 0, main: 0, accessories: 0 };
	for (let index = 0; index < pages; index++) {
		const found = answers[index];
		// Half an order is worse than none.
		if (!found?.rated) return null;
		if (index === 0) {
			if (!found.all) return null;
			totals = {
				all: found.all.totalCount ?? 0,
				main: found.main?.totalCount ?? 0,
				accessories: found.accessories?.totalCount ?? 0,
			};
		}
		for (const { node } of found.rated.edges) {
			const [only, ...others] = node.variants ?? [];
			if (only && others.length === 0) variantOf.set(node.id, only.id);
		}
	}
	return {
		ranked: wanted
			.filter(({ product, variant }) => variantOf.get(product) === variant)
			.map(({ product }) => product),
		totals,
	};
}
