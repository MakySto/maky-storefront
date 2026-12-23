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
import { marketWith } from "./settings";
import { REVIEW_NUMBERS_TAG, reviewOrderTag } from "./tags";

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

async function readRated(market: MarketCode): Promise<CachedRead<readonly RatedProduct[]>> {
	"use cache";
	cacheLife({ stale: 300, revalidate: 600, expire: 3600 });
	cacheTag(REVIEW_NUMBERS_TAG, reviewOrderTag(market));
	const answer = await readPublicRated(market);
	return answer.status === "ok"
		? answered(answer.value.enabled ? answer.value.items : [])
		: faultedDecoration("[reviews] rated products unavailable");
}

export interface RatedOrder {
	readonly copy: ReviewsCopy["listing"];
	readonly items: readonly RatedProduct[];
}

/** `null` when the order cannot be offered: switched off, nothing rated yet, or the CMS did not answer. */
export async function ratedOrder(channel: string): Promise<RatedOrder | null> {
	const read = async (): Promise<RatedOrder | null> => {
		const market = await marketWith(channel, "sorting");
		const rated = market && (await readRated(market.code));
		return rated?.ok && rated.value.length > 0 ? { copy: market!.copy.listing, items: rated.value } : null;
	};
	return (await withinDeadline(read(), WAIT_MS).catch(() => null)) ?? null;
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

/** Which of the rated products this listing holds under its other filters. `null` = it could not be read. */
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
	const answers = await Promise.all(
		Array.from({ length: Math.ceil(products.length / CHUNK) }, (_, index) =>
			executePublicGraphQL(RatedCategoryProductsDocument, {
				variables: {
					...category,
					ratedFilter: { ...filters.all, ids: products.slice(index * CHUNK, (index + 1) * CHUNK) },
					allFilter: filters.all ?? null,
					mainFilter: filters.main ?? null,
					accessoriesFilter: filters.accessories ?? null,
				},
				revalidate: 300,
			}),
		),
	);
	const variantOf = new Map<string, string>();
	let totals: RatedMatches["totals"] = { all: 0, main: 0, accessories: 0 };
	for (const answer of answers) {
		const found = answer.ok ? answer.data.category : null;
		// Half an order is worse than none.
		if (!found?.rated || !found.all) return null;
		totals = {
			all: found.all.totalCount ?? 0,
			main: found.main?.totalCount ?? 0,
			accessories: found.accessories?.totalCount ?? 0,
		};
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
