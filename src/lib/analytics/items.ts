import {
	brandOf,
	ecommerceItem,
	ecommercePayload,
	netIn,
	type EcommerceItem,
	type EcommercePayload,
} from "@/lib/analytics/ecommerce";

/**
 * The items of the funnel events, read from the shapes the storefront already has: the variant the add-to-cart
 * action checks, a cart line, a checkout line, the product page's variant. Each reads the base (Slovak) names Saleor
 * keeps on `Product.name` and `Category.name`, never the market's translation (`ecommerce.ts`).
 */

interface Money {
	amount: number;
	currency: string;
}

type BrandAttribute = { values: ReadonlyArray<{ name?: string | null }> } | null | undefined;

interface ProductNames {
	name?: string | null;
	category?: { name?: string | null } | null;
	brand?: BrandAttribute;
}

/** The variant `addVariantToCart` reads before it adds (`ProductVariantPurchasability.graphql`). */
export interface CheckedVariant {
	id: string;
	name?: string | null;
	pricing?: { price?: { net?: Money | null } | null } | null;
	product?: ProductNames | null;
}

/** The `add_to_cart` item of a confirmed add, or null when Saleor did not name the product. */
export function addToCartAnalytics(
	variant: CheckedVariant | null | undefined,
	quantity: number,
): { currency: string | null; item: EcommerceItem } | null {
	if (!variant) return null;
	const net = variant.pricing?.price?.net ?? null;
	const item = ecommerceItem({
		variantId: variant.id,
		productName: variant.product?.name,
		variantName: variant.name,
		brand: brandOf(variant.product?.brand),
		category: variant.product?.category?.name,
		unitNet: net,
		quantity,
	});
	return item ? { currency: net?.currency ?? null, item } : null;
}

/** The payload of an `add_to_cart` or `remove_from_cart` of one item. */
export function singleItemPayload(
	analytics: { currency: string | null; item: EcommerceItem } | null | undefined,
	quantity?: number,
): EcommercePayload | null {
	if (!analytics) return null;
	const item = quantity === undefined ? analytics.item : { ...analytics.item, quantity };
	return ecommercePayload([item], analytics.currency);
}

/** The event of a confirmed quantity change on a cart line, for the units it added or took away; null for none. */
export function cartChangeEvent(
	analytics: { currency: string | null; item: EcommerceItem } | null | undefined,
	before: number,
	after: number,
): { event: "add_to_cart" | "remove_from_cart"; payload: EcommercePayload } | null {
	if (!analytics || after === before) return null;
	const payload = singleItemPayload(analytics, Math.abs(after - before));
	return payload ? { event: after > before ? "add_to_cart" : "remove_from_cart", payload } : null;
}

/** A line of the cart (`CheckoutFind.graphql`) or of the checkout (`CheckoutLineFragment`). */
export interface CartLineLike {
	quantity: number;
	unitPrice?: { net?: Money | null } | null;
	variant: {
		id: string;
		name?: string | null;
		product: ProductNames;
	};
}

/** The item of one cart line, priced in `currency` (the cart's), with the line's quantity. */
export function cartLineItem(line: CartLineLike, currency: string | null | undefined): EcommerceItem | null {
	return ecommerceItem({
		variantId: line.variant.id,
		productName: line.variant.product.name,
		variantName: line.variant.name,
		brand: brandOf(line.variant.product.brand),
		category: line.variant.product.category?.name,
		unitNet: netIn(currency, line.unitPrice?.net),
		quantity: line.quantity,
	});
}

/** A cart line's item with the cart's currency: what a quantity change or a removal on that line reports. */
export function cartLineAnalytics(
	line: CartLineLike,
	currency: string | null | undefined,
): { currency: string | null; item: EcommerceItem } | null {
	const item = cartLineItem(line, currency);
	return item ? { currency: currency ?? null, item } : null;
}

/** The payload over a whole cart or checkout: `view_cart`, `begin_checkout` and the two checkout steps. */
export function cartPayload(
	lines: ReadonlyArray<CartLineLike>,
	currency: string | null | undefined,
	extra: Omit<EcommercePayload, "items" | "currency" | "value"> = {},
): EcommercePayload | null {
	return ecommercePayload(
		lines.map((line) => cartLineItem(line, currency)),
		currency,
		extra,
	);
}
