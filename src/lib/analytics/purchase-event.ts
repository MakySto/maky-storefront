import { isCodDelivery } from "@/checkout/lib/cod";
import { getLocaleConfigByLocale } from "@/config/locale";
import { resolveCheckoutLocale } from "@/lib/checkout-locale";

/**
 * The GA4 `purchase` event of one Saleor order, as the confirmation page puts it into `dataLayer`.
 *
 * The storefront only fills `dataLayer`; the tags that read it (GA4, the Google Ads conversion) live in
 * GTM-5HNB9CTJ. So every value here is read from the order Saleor created, never from the cart before
 * payment, and nothing here decides a price of its own.
 *
 * - `transaction_id` is the order number the customer sees (`Order.number`), as text. GA4 and Google Ads
 *   both deduplicate on it, which backs up the one-push-per-order rule of the confirmation page.
 * - `value` is the sum of `price * quantity` over the items, without tax and without shipping
 *   (https://developers.google.com/analytics/devguides/collection/ga4/reference/events?event_name=purchase).
 *   `price` is Saleor's `unitPrice.net`: after the line discounts and after the line's share of an
 *   order voucher, so the sum is what the goods really cost.
 * - `tax` is the order's tax (`total.tax`): 0 for a company buying under the reverse charge, where `value`
 *   is the same net sum as for anyone else.
 * - `shipping` is the delivery net of tax. Cash on delivery is a twin delivery method that costs the fee
 *   more (`lib/cod.ts`), so the fee is in `shipping`, never in `value`.
 * - `item_id` is the Saleor variant id (`UHJvZHVjdFZhcmlhbnQ6MjE1` is `ProductVariant:215`): the exact `id`
 *   of the item in every market's Google Merchant feed (`lib/merchant-feed/item.ts`). Google matches a
 *   purchase to a Shopping ad by it, so it is never a SKU or a visible product code.
 * - `item_name` and `item_category` are Saleor's base (Slovak) names, the same in all twelve markets, so a
 *   GA4 report adds a product up across markets instead of listing it once per language.
 * - `feed_country` and `feed_language` sit beside `ecommerce`: the Google Ads conversion tag needs them
 *   for its cart data when one container serves twelve markets.
 *
 * No name, address, e-mail or phone ever goes in here. Enhanced conversions add a hashed e-mail and phone
 * in the browser, and only with `ad_user_data` consent (`purchase-user-data.ts`).
 */

export interface PurchaseItem {
	item_id: string;
	item_name: string;
	item_brand?: string;
	item_category?: string;
	item_variant?: string;
	price: number;
	quantity: number;
	index: number;
}

export interface PurchaseEvent {
	event: "purchase";
	feed_country: string;
	feed_language: string;
	ecommerce: {
		transaction_id: string;
		value: number;
		tax: number;
		shipping: number;
		currency: string;
		coupon?: string;
		payment_type: "cash_on_delivery" | "online";
		items: PurchaseItem[];
	};
}

interface Money {
	amount: number;
	currency: string;
}

/** The part of the confirmation page's order (`order.graphql`) this reads. */
export interface PurchaseOrderInput {
	number: string;
	channel: { slug: string };
	total: { gross: Money; tax: Money };
	shippingPrice: { net?: Money | null; gross: Money };
	voucherCode?: string | null;
	voucher?: { code?: string | null } | null;
	deliveryMethod?: object | null;
	lines: ReadonlyArray<{
		quantity: number;
		productName: string;
		variantName: string;
		productVariantId?: string | null;
		unitPrice: { net?: Money | null; gross: Money };
		variant?: {
			id: string;
			product?: {
				category?: { name: string } | null;
				attributes?: ReadonlyArray<{
					attribute: { externalReference?: string | null };
					values: ReadonlyArray<{ name?: string | null }>;
				}> | null;
			} | null;
		} | null;
	}>;
}

/** The CFM manufacturer attribute, the brand the feed and the product page state. */
const MANUFACTURER_REF = "cfm:attribute:manufacturer";

/** Money as GA4 takes it: a number with at most two decimals, never a float tail like 177.97000000000003. */
function amount(value: number): number {
	return Math.round(value * 100) / 100;
}

function text(value: string | null | undefined): string | undefined {
	const trimmed = value?.replace(/\s+/g, " ").trim();
	return trimmed ? trimmed : undefined;
}

/**
 * The event for an order, or null when the order carries nothing that can be measured honestly: no
 * number, or a currency that differs between its parts.
 */
export function buildPurchaseEvent(order: PurchaseOrderInput): PurchaseEvent | null {
	const transactionId = text(String(order.number ?? ""));
	const currency = order.total.gross.currency;
	if (!transactionId || !currency) return null;

	const items: PurchaseItem[] = [];
	for (const line of order.lines) {
		const unit = line.unitPrice.net ?? null;
		if (!unit || unit.currency !== currency || !(line.quantity > 0)) return null;

		const itemId = text(line.variant?.id) ?? text(line.productVariantId);
		const name = text(line.productName) ?? "";
		const brand = text(
			line.variant?.product?.attributes?.find((a) => a.attribute.externalReference === MANUFACTURER_REF)
				?.values[0]?.name,
		);
		const category = text(line.variant?.product?.category?.name);
		const variant = text(line.variantName);

		items.push({
			// A line whose variant Saleor no longer knows still counts toward the value; it only cannot be
			// matched to a feed item. An empty id would be worse than the name alone.
			item_id: itemId ?? name,
			item_name: name,
			...(brand ? { item_brand: brand } : {}),
			...(category ? { item_category: category } : {}),
			...(variant && variant !== name ? { item_variant: variant } : {}),
			price: amount(unit.amount),
			quantity: line.quantity,
			index: items.length,
		});
	}

	const shippingNet = order.shippingPrice.net ?? null;
	if (shippingNet && shippingNet.currency !== currency) return null;
	if (order.total.tax.currency !== currency) return null;

	const coupon = text(order.voucherCode) ?? text(order.voucher?.code);
	const locale = resolveCheckoutLocale(order.channel.slug);
	const feedLanguage = getLocaleConfigByLocale(locale).htmlLang;
	const feedCountry = locale.split("-")[1] ?? "";

	return {
		event: "purchase",
		feed_country: feedCountry,
		feed_language: feedLanguage,
		ecommerce: {
			transaction_id: transactionId,
			value: amount(items.reduce((sum, item) => sum + item.price * item.quantity, 0)),
			tax: amount(order.total.tax.amount),
			shipping: amount(shippingNet?.amount ?? 0),
			currency,
			...(coupon ? { coupon } : {}),
			payment_type: isCodDelivery(order.deliveryMethod) ? "cash_on_delivery" : "online",
			items,
		},
	};
}
