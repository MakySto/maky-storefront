import "server-only";
import { baseSlugOfCategory } from "@/config/category-routes";
import { type ProductDetailsQuery } from "@/gql/graphql";
import { sharedBarsAt, type Bars } from "./parts";

/** What a product page is about, for ratings and questions: exactly one variant, or none chosen yet. */
export interface Reviewed {
	readonly productId: string;
	readonly slug: string;
	readonly name: string;
	/** `null` while a product with several variants has none chosen. The first one is never assumed. */
	readonly variantId: string | null;
	/** Only where the product has more than one. */
	readonly variantName: string | null;
	/** A roof-rack set is called "zostava", everything else "produkt". */
	readonly isSet: boolean;
	/** The documented bars of the set at this moment. */
	readonly bars: Bars | null;
}

const RACKS = /(?:^|-)stresne-nosice(?:-|$)/;

export function reviewedProduct(
	product: NonNullable<ProductDetailsQuery["product"]>,
	channel: string,
	variantId: string | undefined,
): Reviewed {
	const variants = product.variants ?? [];
	const variant = variants.find(({ id }) => id === variantId);
	const bars = sharedBarsAt(variant?.composition, Date.now());
	return {
		productId: product.id,
		slug: product.slug,
		name: product.name,
		variantId: variant?.id ?? null,
		variantName: variants.length > 1 ? variant?.name ?? null : null,
		isSet: Boolean(bars) || RACKS.test(baseSlugOfCategory(channel, product.category) ?? ""),
		bars,
	};
}

export const variantSubject = (variantId: string): string => `variant:${variantId}`;
