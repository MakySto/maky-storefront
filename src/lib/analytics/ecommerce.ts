/**
 * The GA4 ecommerce events of the shopping funnel, as the storefront puts them into `dataLayer`.
 *
 * Level 2 of the purchase measurement (`docs/design/meranie-nakupov-datalayer.md`): what a customer looked at, put
 * into the cart, took out of it and how far they got in the checkout, in the shape the `purchase` event already uses
 * (`purchase-event.ts`), so that one product is one row in a GA4 report from the listing to the order:
 *
 * - `item_id` is the Saleor variant id, the `<g:id>` of the Google Merchant feed;
 * - `item_name` and `item_category` are Saleor's base (Slovak) names, the same in every market;
 * - `item_brand` is the manufacturer attribute; `item_variant` the variant's public code where it differs from the
 *   name;
 * - `price` is the unit price without tax (Saleor's `net`), and `value` the sum of `price * quantity`, as in
 *   `purchase`. An item whose net price is not known carries no price, and the event then carries no value: a
 *   guessed price would be worse than none.
 *
 * The storefront only fills `dataLayer`; the tags that read it live in GTM-5HNB9CTJ and Consent Mode decides there
 * what they may send. No name, address, e-mail or phone ever goes into these events.
 */

export type EcommerceEventName =
	| "view_item_list"
	| "select_item"
	| "view_item"
	| "add_to_cart"
	| "remove_from_cart"
	| "view_cart"
	| "begin_checkout"
	| "add_shipping_info"
	| "add_payment_info";

export interface EcommerceItem {
	item_id: string;
	item_name: string;
	item_brand?: string;
	item_category?: string;
	item_variant?: string;
	item_list_id?: string;
	item_list_name?: string;
	price?: number;
	quantity?: number;
	index?: number;
}

export interface EcommercePayload {
	currency?: string;
	value?: number;
	coupon?: string;
	shipping_tier?: string;
	payment_type?: string;
	item_list_id?: string;
	item_list_name?: string;
	items: EcommerceItem[];
}

interface Money {
	amount: number;
	currency: string;
}

/** What one item is read from, wherever the storefront meets it: a listing card, the product page, a cart line. */
export interface ItemSource {
	variantId: string | null | undefined;
	/** Saleor's base product name (`Product.name`), never the market's translation. */
	productName: string | null | undefined;
	/** The variant's name, which in this catalogue is its public product code. */
	variantName?: string | null;
	brand?: string | null;
	/** Saleor's base category name. */
	category?: string | null;
	/** The unit price without tax, after discounts. */
	unitNet?: Money | null;
	quantity?: number;
}

/** Money as GA4 takes it: at most two decimals, never a float tail like 177.97000000000003. */
export function amount(value: number): number {
	return Math.round(value * 100) / 100;
}

function text(value: string | null | undefined): string | undefined {
	const trimmed = value?.replace(/\s+/g, " ").trim();
	return trimmed ? trimmed : undefined;
}

/** The manufacturer of a product, from the `manufacturer` attribute as a query selects it (`attribute(slug:)`). */
export function brandOf(
	attribute: { values: ReadonlyArray<{ name?: string | null }> } | null | undefined,
): string | undefined {
	return text(attribute?.values[0]?.name);
}

/**
 * One item of an event, or null when the source has neither a variant id nor a name: an item GA4 cannot attribute
 * to anything is left out rather than sent empty.
 */
export function ecommerceItem(source: ItemSource): EcommerceItem | null {
	const id = text(source.variantId);
	const name = text(source.productName);
	if (!id || !name) return null;

	const brand = text(source.brand);
	const category = text(source.category);
	const variant = text(source.variantName);
	const unit = source.unitNet && Number.isFinite(source.unitNet.amount) ? source.unitNet : null;
	const quantity =
		source.quantity !== undefined && Number.isFinite(source.quantity) && source.quantity > 0
			? Math.trunc(source.quantity)
			: undefined;

	return {
		item_id: id,
		item_name: name,
		...(brand ? { item_brand: brand } : {}),
		...(category ? { item_category: category } : {}),
		...(variant && variant !== name ? { item_variant: variant } : {}),
		...(unit ? { price: amount(unit.amount) } : {}),
		...(quantity !== undefined ? { quantity } : {}),
	};
}

/**
 * The payload of an event over these items: `index` in the order given, the currency of their prices, and `value`
 * as the sum of `price * quantity` when every item has both. Items in another currency than the first priced one
 * lose their price: one event is one currency.
 */
export function ecommercePayload(
	items: ReadonlyArray<EcommerceItem | null>,
	currency: string | null | undefined,
	extra: Omit<EcommercePayload, "items" | "currency" | "value"> = {},
): EcommercePayload | null {
	const present = items.filter((item): item is EcommerceItem => item !== null);
	if (present.length === 0) return null;

	const indexed = present.map((item, index) => ({ ...item, index }));
	const priced = indexed.every((item) => item.price !== undefined && item.quantity !== undefined);
	const cleanCurrency = text(currency);

	return {
		...(cleanCurrency ? { currency: cleanCurrency } : {}),
		...(cleanCurrency && priced
			? { value: amount(indexed.reduce((sum, item) => sum + item.price! * item.quantity!, 0)) }
			: {}),
		...extra,
		items: cleanCurrency ? indexed : indexed.map(({ price: _price, ...item }) => item),
	};
}

/** The net unit price an item is priced with, or null when the currency is not the event's. */
export function netIn(currency: string | null | undefined, money: Money | null | undefined): Money | null {
	return money && currency && money.currency === currency ? money : null;
}

type DataLayer = { push(...items: unknown[]): unknown };

function pageDataLayer(): DataLayer | null {
	if (typeof window === "undefined") return null;
	const w = window as Window & { dataLayer?: unknown[] };
	w.dataLayer = w.dataLayer || [];
	// Through the array's own push, which the URL redaction (`analytics-url-redaction.ts`) and the tag manager wrap.
	return { push: (...items: unknown[]) => w.dataLayer!.push(...items) };
}

/**
 * Puts one event into `dataLayer`, after clearing the previous ecommerce object as Google asks, so that no field of
 * an earlier event is merged into this one. Returns whether it pushed.
 */
export function pushEcommerceEvent(
	event: EcommerceEventName,
	payload: EcommercePayload | null,
	dataLayer: DataLayer | null = pageDataLayer(),
): boolean {
	if (!payload || !dataLayer) return false;
	try {
		dataLayer.push({ ecommerce: null });
		dataLayer.push({ event, ecommerce: payload });
		return true;
	} catch (error) {
		// Measurement never breaks the page.
		console.error(`[analytics] ${event} failed:`, error);
		return false;
	}
}

type TabStorage = Pick<Storage, "getItem" | "setItem">;

function sessionStorageOrNull(): TabStorage | null {
	try {
		return typeof window === "undefined" ? null : window.sessionStorage;
	} catch {
		return null;
	}
}

const ONCE_PREFIX = "maky-ga4-once:";
/** Where a tab whose storage refuses keeps what it has counted, for the life of the page. */
const countedInPage = new Set<string>();

/**
 * Whether `key` is measured for the first time in this tab, and from now on it is not. For the steps of the
 * checkout, which a reload or a step back would otherwise count again. A tab whose storage refuses counts it once
 * per page.
 */
export function firstTimeInTab(key: string, storage: TabStorage | null = sessionStorageOrNull()): boolean {
	const name = ONCE_PREFIX + key;
	if (countedInPage.has(name)) return false;
	countedInPage.add(name);
	try {
		if (storage?.getItem(name)) return false;
		storage?.setItem(name, "1");
	} catch {
		// A full or refusing storage: the page's own memory above still counts it once.
	}
	return true;
}
