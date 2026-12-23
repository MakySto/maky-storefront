import "server-only";
import { createHash } from "node:crypto";
import { canonicalJson } from "@/lib/fitment/dataset-hash";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { type FitmentDataset } from "@/lib/fitment/contract";
import { documentedRowsForProduct } from "@/lib/fitment/resolve";

/**
 * What an answer about fit stands on: the fitment rows of one variant, as a short digest of what they say. Not
 * the version of the whole dataset, which CFM publishes often: an answer about one set must not vanish because
 * another maker's rack was added. A question carries the digest the customer was looking at, our answer keeps
 * it, and an answer whose digest is no longer current is taken off the page and sent back to a person.
 */

export function fitVersionIn(
	dataset: FitmentDataset,
	{ productId, variantId }: { productId: string; variantId: string },
): string {
	const rows = documentedRowsForProduct(dataset, productId).flatMap(
		({ applicationId: _id, products, ...row }) => {
			const own = products.filter(({ saleorVariantId }) => saleorVariantId === variantId);
			return own.length ? [canonicalJson({ ...row, products: own })] : [];
		},
	);
	return `fit-${createHash("sha256").update(rows.sort().join("\n"), "utf8").digest("hex").slice(0, 12)}`;
}

/** `null` while there is no dataset to stand on. */
export async function fitVersionOf(product: {
	productId: string;
	variantId: string;
}): Promise<string | null> {
	try {
		const { dataset } = await loadFitmentDataset();
		return dataset ? fitVersionIn(dataset, product) : null;
	} catch {
		return null;
	}
}
