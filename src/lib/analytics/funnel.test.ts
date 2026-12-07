import { describe, expect, it } from "vitest";

import {
	beginCheckoutKey,
	checkoutPayload,
	chosenDelivery,
	paymentInfoKey,
	shippingInfoKey,
	type CheckoutLike,
} from "@/lib/analytics/checkout-events";
import {
	ecommerceItem,
	ecommercePayload,
	firstTimeInTab,
	pushEcommerceEvent,
	type EcommerceItem,
} from "@/lib/analytics/ecommerce";
import {
	addToCartAnalytics,
	cartChangeEvent,
	cartLineAnalytics,
	cartPayload,
	singleItemPayload,
	type CartLineLike,
} from "@/lib/analytics/items";
import { baseNamesById } from "@/lib/analytics/base-names";
import { buildPurchaseEvent } from "@/lib/analytics/purchase-event";
import { hasAdUserDataConsent } from "@/lib/analytics/purchase-user-data";
import { CONSENT_MAX_AGE_MS, readStoredConsent } from "@/lib/consent/stored-consent";
import { itemListPayload, selectItemPayload } from "@/ui/components/plp/item-list-measurement";

const eur = (amount: number) => ({ amount, currency: "EUR" });

const CHAINS_ID = "UHJvZHVjdFZhcmlhbnQ6MjE1"; // ProductVariant:215
const ADAPTER_ID = "UHJvZHVjdFZhcmlhbnQ6NDI2"; // ProductVariant:426

/** A cart line as `CheckoutFind` and `CheckoutLineFragment` read it: base names, the maker, the net unit price. */
function chainsLine(quantity = 1): CartLineLike {
	return {
		quantity,
		unitPrice: { net: eur(121.95) },
		variant: {
			id: CHAINS_ID,
			name: "Pilot-Pro 9 mm, 225/45 R17",
			product: {
				name: "Snehové reťaze SnowDrive Pilot-Pro",
				category: { name: "Snehové reťaze" },
				brand: { values: [{ name: "SnowDrive" }] },
			},
		},
	};
}

function adapterLine(quantity = 2): CartLineLike {
	return {
		quantity,
		unitPrice: { net: eur(27.81) },
		variant: {
			id: ADAPTER_ID,
			name: "Adaptér Peruzzo PZ-859",
			product: { name: "Adaptér Peruzzo PZ-859", category: null, brand: { values: [] } },
		},
	};
}

function memoryStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value),
		removeItem: (key: string) => void data.delete(key),
		data,
	};
}

function recorder() {
	const pushed: unknown[] = [];
	return { pushed, push: (...items: unknown[]) => pushed.push(...items) };
}

describe("the items of the funnel", () => {
	it("name a product as the purchase does: variant id of the feed, base names, maker, net price", () => {
		const item = ecommerceItem({
			variantId: CHAINS_ID,
			productName: "  Snehové reťaze  SnowDrive Pilot-Pro ",
			variantName: "Pilot-Pro 9 mm, 225/45 R17",
			brand: "SnowDrive",
			category: "Snehové reťaze",
			unitNet: eur(121.949999),
			quantity: 1,
		});
		expect(item).toEqual({
			item_id: CHAINS_ID,
			item_name: "Snehové reťaze SnowDrive Pilot-Pro",
			item_brand: "SnowDrive",
			item_category: "Snehové reťaze",
			item_variant: "Pilot-Pro 9 mm, 225/45 R17",
			price: 121.95,
			quantity: 1,
		});
		expect(atob(item!.item_id)).toBe("ProductVariant:215");
	});

	it("is the same item in the cart as in the order the cart becomes", () => {
		const purchase = buildPurchaseEvent({
			number: "1",
			channel: { slug: "de-eur" },
			total: { gross: eur(150), tax: eur(28.05) },
			shippingPrice: { gross: eur(0), net: eur(0) },
			lines: [
				{
					quantity: 1,
					productName: "Snehové reťaze SnowDrive Pilot-Pro",
					variantName: "Pilot-Pro 9 mm, 225/45 R17",
					productVariantId: CHAINS_ID,
					unitPrice: { gross: eur(150), net: eur(121.95) },
					variant: {
						id: CHAINS_ID,
						product: {
							category: { name: "Snehové reťaze" },
							attributes: [
								{
									attribute: { externalReference: "cfm:attribute:manufacturer" },
									values: [{ name: "SnowDrive" }],
								},
							],
						},
					},
				},
			],
		});
		const { index: _index, ...purchased } = purchase!.ecommerce.items[0];
		expect(cartLineAnalytics(chainsLine(), "EUR")!.item).toEqual(purchased);
	});

	it("leave out an item with no id or no name, and a price whose currency is not the event's", () => {
		expect(ecommerceItem({ variantId: "", productName: "X" })).toBeNull();
		expect(ecommerceItem({ variantId: CHAINS_ID, productName: "  " })).toBeNull();
		const line = cartLineAnalytics(chainsLine(), "CZK")!;
		expect(line.item.price).toBeUndefined();
		// No price on an item: no value on the event, rather than a value that leaves it out.
		const payload = cartPayload([chainsLine(), adapterLine()], "CZK")!;
		expect(payload).not.toHaveProperty("value");
		expect(payload.currency).toBe("CZK");
		expect(payload.items.map((item) => [item.item_id, item.index, "price" in item])).toEqual([
			[CHAINS_ID, 0, false],
			[ADAPTER_ID, 1, false],
		]);
	});

	it("sum the value as purchase does: net price × quantity, two decimals", () => {
		expect(cartPayload([chainsLine(1), adapterLine(2)], "EUR")).toMatchObject({
			currency: "EUR",
			value: 177.57,
			items: [
				{ item_id: CHAINS_ID, price: 121.95, quantity: 1, index: 0 },
				{ item_id: ADAPTER_ID, price: 27.81, quantity: 2, index: 1 },
			],
		});
		expect(ecommercePayload([], "EUR")).toBeNull();
		expect(ecommercePayload([null], "EUR")).toBeNull();
	});
});

describe("add_to_cart from the add-to-cart action", () => {
	const checked = {
		id: CHAINS_ID,
		name: "Pilot-Pro 9 mm, 225/45 R17",
		pricing: { price: { net: eur(121.95) } },
		product: {
			name: "Snehové reťaze SnowDrive Pilot-Pro",
			category: { name: "Snehové reťaze" },
			brand: { values: [{ name: "SnowDrive" }] },
		},
	};

	it("reports the variant Saleor checked, with the quantity added and its value", () => {
		expect(singleItemPayload(addToCartAnalytics(checked, 3))).toEqual({
			currency: "EUR",
			value: 365.85,
			items: [
				{
					item_id: CHAINS_ID,
					item_name: "Snehové reťaze SnowDrive Pilot-Pro",
					item_brand: "SnowDrive",
					item_category: "Snehové reťaze",
					item_variant: "Pilot-Pro 9 mm, 225/45 R17",
					price: 121.95,
					quantity: 3,
					index: 0,
				},
			],
		});
	});

	it("sends nothing for an answer that does not name the product", () => {
		expect(
			addToCartAnalytics({ id: CHAINS_ID, product: { isAvailableForPurchase: true } as never }, 1),
		).toBeNull();
		expect(addToCartAnalytics(null, 1)).toBeNull();
		expect(singleItemPayload(null)).toBeNull();
	});

	it("reports a quantity changed in the cart as the units added or taken away", () => {
		const analytics = cartLineAnalytics(chainsLine(2), "EUR");
		expect(cartChangeEvent(analytics, 2, 5)).toMatchObject({
			event: "add_to_cart",
			payload: { value: 365.85, items: [{ quantity: 3 }] },
		});
		expect(cartChangeEvent(analytics, 2, 0)).toMatchObject({
			event: "remove_from_cart",
			payload: { value: 243.9, items: [{ quantity: 2 }] },
		});
		expect(cartChangeEvent(analytics, 2, 2)).toBeNull();
		expect(cartChangeEvent(null, 2, 0)).toBeNull();
	});
});

describe("the list events", () => {
	const list = { id: "category:snehove-retaze", name: "Snehové reťaze" };
	const cards = [
		{
			id: "UHJvZHVjdDox",
			analytics: { item_id: CHAINS_ID, item_name: "Snehové reťaze SnowDrive Pilot-Pro" },
		},
		// A card the measurement cannot name is not counted, and does not shift the positions after it.
		{ id: "UHJvZHVjdDoy", analytics: null },
		{ id: "UHJvZHVjdDoz", analytics: { item_id: ADAPTER_ID, item_name: "Adaptér Peruzzo PZ-859" } },
	];

	it("show the cards of the list in their order, under the list's name, without prices", () => {
		expect(itemListPayload(cards, list)).toEqual({
			item_list_id: "category:snehove-retaze",
			item_list_name: "Snehové reťaze",
			items: [
				{ ...cards[0].analytics, ...{ item_list_id: list.id, item_list_name: list.name }, index: 0 },
				{ ...cards[2].analytics, ...{ item_list_id: list.id, item_list_name: list.name }, index: 1 },
			],
		});
	});

	it("read the base names of a listing by product id, as Saleor returned them", () => {
		const names = baseNamesById([
			{ id: "p1", name: "Strešný nosič", category: { name: "Strešné nosiče" } },
			{ id: "p2", name: "Adaptér", category: null },
		]);
		expect(names.get("p1")).toEqual({ name: "Strešný nosič", category: "Strešné nosiče" });
		expect(names.get("p2")).toEqual({ name: "Adaptér", category: null });
		expect(names.get("p3")).toBeUndefined();
	});

	it("tell which card was chosen, at the position it had in the list", () => {
		expect(selectItemPayload(cards, "UHJvZHVjdDoz", list)).toEqual({
			item_list_id: list.id,
			item_list_name: list.name,
			items: [expect.objectContaining({ item_id: ADAPTER_ID, index: 1 })],
		});
		expect(selectItemPayload(cards, "UHJvZHVjdDoy", list)).toBeNull();
		expect(selectItemPayload(cards, "unknown", list)).toBeNull();
	});
});

describe("pushEcommerceEvent", () => {
	it("clears the previous ecommerce object, then pushes the event", () => {
		const layer = recorder();
		const payload = cartPayload([chainsLine()], "EUR");
		expect(pushEcommerceEvent("view_cart", payload, layer)).toBe(true);
		expect(layer.pushed).toEqual([{ ecommerce: null }, { event: "view_cart", ecommerce: payload }]);
	});

	it("pushes nothing without a payload, and never throws into the page", () => {
		const layer = recorder();
		expect(pushEcommerceEvent("view_item", null, layer)).toBe(false);
		expect(layer.pushed).toEqual([]);
		const broken = {
			push: () => {
				throw new Error("blocked");
			},
		};
		expect(pushEcommerceEvent("view_item", cartPayload([chainsLine()], "EUR"), broken)).toBe(false);
	});

	it("carries no personal data", () => {
		const layer = recorder();
		pushEcommerceEvent("add_to_cart", singleItemPayload(cartLineAnalytics(chainsLine(), "EUR")), layer);
		expect(JSON.stringify(layer.pushed)).not.toMatch(/@|\+421|email|phone|address/i);
	});
});

describe("the checkout events", () => {
	function checkout(overrides: Partial<CheckoutLike> = {}): CheckoutLike {
		return {
			id: "Q2hlY2tvdXQ6MQ==",
			voucherCode: "ZIMA10",
			totalPrice: { gross: eur(225.41) },
			deliveryMethod: { id: "U2hpcHBpbmdNZXRob2Q6MTk=" },
			shippingMethods: [
				{ id: "U2hpcHBpbmdNZXRob2Q6Mg==", name: "Doručenie na adresu", metadata: [] },
				{
					id: "U2hpcHBpbmdNZXRob2Q6MTk=",
					name: "Doručenie na adresu, platba na dobierku",
					metadata: [{ key: "maky_cod_for", value: "U2hpcHBpbmdNZXRob2Q6Mg==" }],
				},
			],
			lines: [chainsLine(1), adapterLine(2)],
			...overrides,
		};
	}

	it("report every line, the code and the delivery the customer chose", () => {
		const twin = checkout();
		const delivery = chosenDelivery(twin);
		// Cash on delivery is the base delivery's twin: one delivery, not a second one.
		expect(delivery).toMatchObject({ id: "U2hpcHBpbmdNZXRob2Q6Mg==", name: "Doručenie na adresu" });
		expect(checkoutPayload(twin, { shipping_tier: delivery!.name })).toMatchObject({
			currency: "EUR",
			value: 177.57,
			coupon: "ZIMA10",
			shipping_tier: "Doručenie na adresu",
			items: [{ item_id: CHAINS_ID }, { item_id: ADAPTER_ID }],
		});
		expect(shippingInfoKey(twin, delivery!.id)).toBe(
			shippingInfoKey(checkout({ deliveryMethod: { id: "U2hpcHBpbmdNZXRob2Q6Mg==" } }), delivery!.id),
		);
	});

	it("say nothing about a delivery before one is chosen, and no code when there is none", () => {
		expect(chosenDelivery(checkout({ deliveryMethod: null }))).toBeNull();
		expect(checkoutPayload(checkout({ voucherCode: " " }))).not.toHaveProperty("coupon");
	});

	it("count each step once per checkout in a tab", () => {
		const storage = memoryStorage();
		const c = checkout({ id: "once-test-checkout" });
		expect(firstTimeInTab(beginCheckoutKey(c), storage)).toBe(true);
		expect(firstTimeInTab(beginCheckoutKey(c), storage)).toBe(false);
		// A reload: a new page, the same tab storage.
		expect(firstTimeInTab(paymentInfoKey(c, "online"), storage)).toBe(true);
		expect(firstTimeInTab(paymentInfoKey(c, "cash_on_delivery"), storage)).toBe(true);
		expect(storage.data.size).toBe(3);
	});

	it("count once per page where the tab storage refuses", () => {
		const refusing = {
			getItem: () => {
				throw new Error("denied");
			},
			setItem: () => {
				throw new Error("denied");
			},
		};
		expect(firstTimeInTab("refusing-storage-key", refusing)).toBe(true);
		expect(firstTimeInTab("refusing-storage-key", refusing)).toBe(false);
		expect(firstTimeInTab("null-storage-key", null)).toBe(true);
		expect(firstTimeInTab("null-storage-key", null)).toBe(false);
	});
});

describe("a cookie choice counts for twelve months", () => {
	const made = Date.UTC(2026, 11, 7);
	const record = (consent: Record<string, string>) =>
		memoryStorage({ "maky-consent": JSON.stringify({ v: 1, ts: made, consent }) });
	const marketing = {
		analytics_storage: "granted",
		ad_storage: "granted",
		ad_user_data: "granted",
		ad_personalization: "granted",
		personalization_storage: "granted",
	};

	it("counts until twelve months have passed, then the banner asks again", () => {
		expect(readStoredConsent(record(marketing), made + CONSENT_MAX_AGE_MS - 1)).not.toBeNull();
		expect(readStoredConsent(record(marketing), made + CONSENT_MAX_AGE_MS)).toBeNull();
		expect(hasAdUserDataConsent(record(marketing), made + 1)).toBe(true);
		// An old yes is no longer a yes: no hashed e-mail or phone on the purchase.
		expect(hasAdUserDataConsent(record(marketing), made + CONSENT_MAX_AGE_MS)).toBe(false);
	});

	it("does not count a record without a time, or one that does not parse", () => {
		const timeless = memoryStorage({ "maky-consent": JSON.stringify({ v: 1, consent: marketing }) });
		expect(readStoredConsent(timeless, made)).toBeNull();
		expect(readStoredConsent(memoryStorage({ "maky-consent": "{not json" }), made)).toBeNull();
		expect(readStoredConsent(memoryStorage(), made)).toBeNull();
		expect(readStoredConsent(null, made)).toBeNull();
	});
});

// Kept typed: an item is what GA4 documents for its recommended ecommerce events, nothing more.
const _shape: EcommerceItem = { item_id: "x", item_name: "y" };
void _shape;
