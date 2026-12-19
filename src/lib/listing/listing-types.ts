import { ListingProductTypesDocument } from "@/gql/graphql";
import { executePublicGraphQL } from "@/lib/graphql";
import { logUpstreamError, upstreamError } from "@/lib/saleor/resource-outcome";

/** Neither the category split nor the search index can be built from half the product types. */
export async function readListingTypes(signal?: AbortSignal) {
	const result = await executePublicGraphQL(ListingProductTypesDocument, { cache: "no-store", signal });
	if (!result.ok) {
		logUpstreamError("listing-types", upstreamError(result), {});
		throw new Error("Listing product types did not resolve");
	}
	const connection = result.data.productTypes;
	if (!connection || connection.pageInfo.hasNextPage) {
		throw new Error("Missing or incomplete listing product types");
	}
	return connection;
}

export type ListingTypesReader = typeof readListingTypes;
