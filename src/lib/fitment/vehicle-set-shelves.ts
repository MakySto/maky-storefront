import "server-only";

import { cache } from "react";

import { getLocaleFromChannel } from "@/config/locale";
import { VehicleSetShelvesDocument, type VehicleSetShelvesQuery } from "@/gql/graphql";
import { CACHE_PROFILES, buildTag } from "@/lib/cache-manifest";
import { executePublicGraphQL, type GraphQLResult } from "@/lib/graphql";

/**
 * Which of a car's verified sets this channel sells, and the shelf (category) each one is on.
 *
 * The roof-rack family's listing asks three questions of a saved car that the listing query alone
 * cannot answer, because it returns one page of one shelf:
 *
 *   - how many of the car's sets each sub-shelf holds (the chips: "Nordrive 12", "Thule 0");
 *   - whether a car has sets on the van shelf, so "Strešné nosiče" can point a van there;
 *   - which sets the parameter filters may speak for: only those this channel can list.
 *
 * One read answers all three: the category of every product among the car's ids, for the products
 * Saleor returns in this channel. Hidden, withdrawn and unpublished products are not returned, so the
 * counts beside a list are that list's counts.
 *
 * `null` is "not known" (no ids, or Saleor failed) and every caller treats it as "say nothing":
 * the chips keep no counts, the van hint is not shown and no parameter filter is offered.
 */
export interface VehicleSetShelves {
	/** Product id → Saleor category id, for every set of the car this channel sells. */
	readonly categoryOf: ReadonlyMap<string, string>;
}

/** Saleor refuses `first:` above 100. */
const PAGE = 100;
/** A car's sets are a few dozen; this is a bound on a runaway, not a working limit. */
const MAX_PAGES = 20;

/** The ids are the cache key, in one order, so two renders of one car share one read. */
const keyOf = (ids: readonly string[]): string => [...new Set(ids)].sort().join(",");

const readShelves = cache(async function readShelves(
	channel: string,
	key: string,
): Promise<VehicleSetShelves | null> {
	const ids = key ? key.split(",") : [];
	// `filter: { ids: [] }` answers the whole catalogue; never ask it.
	if (ids.length === 0) return null;
	const tag = buildTag(CACHE_PROFILES.fitmentOffers, { channel, locale: getLocaleFromChannel(channel) });
	const categoryOf = new Map<string, string>();
	let after: string | null = null;
	for (let page = 0; page < MAX_PAGES; page += 1) {
		const result: GraphQLResult<VehicleSetShelvesQuery> = await executePublicGraphQL(
			VehicleSetShelvesDocument,
			{
				variables: { ids, channel, first: PAGE, after },
				revalidate: 300,
				tags: [tag],
			},
		);
		if (!result.ok) {
			console.warn("[fitment] the shelves of a car's sets are unknown:", result.error.message);
			return null;
		}
		const products: VehicleSetShelvesQuery["products"] = result.data.products;
		for (const edge of products?.edges ?? []) {
			const category = edge.node.category?.id;
			if (category) categoryOf.set(edge.node.id, category);
		}
		if (!products?.pageInfo.hasNextPage || !products.pageInfo.endCursor) return { categoryOf };
		after = products.pageInfo.endCursor;
	}
	return { categoryOf };
});

export function getVehicleSetShelves(
	channel: string,
	productIds: readonly string[],
): Promise<VehicleSetShelves | null> {
	return readShelves(channel, keyOf(productIds)).catch((error: unknown) => {
		console.warn(
			"[fitment] the shelves of a car's sets are unknown:",
			error instanceof Error ? error.message : error,
		);
		return null;
	});
}

/** How many of the car's sets each shelf holds. */
export function setsPerShelf(shelves: VehicleSetShelves): ReadonlyMap<string, number> {
	const counts = new Map<string, number>();
	for (const category of shelves.categoryOf.values()) counts.set(category, (counts.get(category) ?? 0) + 1);
	return counts;
}
