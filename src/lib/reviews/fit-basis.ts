import "server-only";
import { createHash } from "node:crypto";
import { canonicalJson } from "@/lib/fitment/dataset-hash";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { isSimulatedDataset, type FitmentDataset } from "@/lib/fitment/contract";
import { documentedRowsForProduct, isDatasetStale } from "@/lib/fitment/resolve";

/**
 * What an answer about fit stands on: the fitment rows of one variant, as a short digest of what they say. Not
 * the version of the whole dataset, which CFM publishes often: an answer about one set must not vanish because
 * another maker's rack was added. A question carries the digest the customer was looking at, our answer keeps
 * it, and an answer whose digest is no longer current is taken off the page and sent back to a person.
 */

export type Fit =
	/** Rows that say something about this very variant, right now. */
	| { readonly state: "rows"; readonly version: string }
	/** The data are there and say nothing about it. */
	| { readonly state: "none" }
	/** No data, test data, or data past their own date. Nothing follows from that. */
	| { readonly state: "unavailable" };

/** What the CMS is told when the rows an answer stood on are gone. */
export const NO_ROWS = "fit-none";

export function fitIn(
	dataset: FitmentDataset,
	{ productId, variantId }: { productId: string; variantId: string },
	now: number = Date.now(),
): Fit {
	if (isSimulatedDataset(dataset) || isDatasetStale(dataset, now)) return { state: "unavailable" };
	const rows = documentedRowsForProduct(dataset, productId).flatMap(
		({ applicationId: _id, products, ...row }) => {
			const own = products.filter(({ saleorVariantId }) => saleorVariantId === variantId);
			return own.length ? [canonicalJson({ ...row, products: own })] : [];
		},
	);
	if (!rows.length) return { state: "none" };
	const digest = createHash("sha256").update(rows.sort().join("\n"), "utf8").digest("hex").slice(0, 12);
	return { state: "rows", version: `fit-${digest}` };
}

export async function fitOf(product: { productId: string; variantId: string }): Promise<Fit> {
	try {
		const { dataset } = await loadFitmentDataset();
		return dataset ? fitIn(dataset, product) : { state: "unavailable" };
	} catch {
		return { state: "unavailable" };
	}
}

/** What a new question carries: the rows the customer was looking at, `null` when there were none. */
export async function fitVersionOf(product: {
	productId: string;
	variantId: string;
}): Promise<string | null> {
	const fit = await fitOf(product);
	return fit.state === "rows" ? fit.version : null;
}
