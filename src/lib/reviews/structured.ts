import { type buildProductJsonLd } from "@/lib/seo";
import { type ProductJsonLdOptions } from "@/lib/seo/product-jsonld-options";
import { type Summary } from "./contract/types.generated";
import { machineMean } from "./maths";

type JsonLd = ReturnType<typeof buildProductJsonLd>;

/**
 * The product's structured data with the rating of the variant on the page, added to the node of exactly that
 * variant. The mean is the visible one, the count is every published vote. Without votes, or when it is not
 * certain which node the variant is, the markup stays as it was. The rating of the bars and the rating of the
 * shop never go in here.
 */
export function withRating(
	jsonLd: JsonLd,
	variants: NonNullable<ProductJsonLdOptions["variants"]>,
	position: number,
	summary: Summary,
): JsonLd {
	const mean = machineMean(summary.stars1to5);
	if (!jsonLd || !mean || !variants[position]) return jsonLd;
	const aggregateRating = {
		"@type": "AggregateRating" as const,
		ratingValue: mean,
		ratingCount: summary.ratingCount,
		bestRating: 5,
		worstRating: 1,
	};
	if (!("hasVariant" in jsonLd)) return variants.length === 1 ? { ...jsonLd, aggregateRating } : jsonLd;
	// The group lists the variants that have a price, in the order of the product.
	if (!variants[position].price || !Array.isArray(jsonLd.hasVariant)) return jsonLd;
	const index = variants.slice(0, position).filter(({ price }) => price).length;
	const nodes = [...jsonLd.hasVariant];
	const node = nodes[index];
	if (!node || typeof node !== "object") return jsonLd;
	nodes[index] = { ...node, aggregateRating } as (typeof nodes)[number];
	return { ...jsonLd, hasVariant: nodes } as JsonLd;
}
