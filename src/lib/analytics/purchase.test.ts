import { describe, expect, it } from "vitest";

import { buildPurchaseEvent, type PurchaseOrderInput } from "@/lib/analytics/purchase-event";
import { markOrderPlaced, ORDER_PLACED_KEY, takeOrderPlaced } from "@/lib/analytics/purchase-marker";
import {
	hasAdUserDataConsent,
	normalizeEmail,
	normalizePhone,
	purchaseUserData,
} from "@/lib/analytics/purchase-user-data";
import { type PurchaseOrder, pushPurchaseOnce } from "@/lib/analytics/push-purchase";

const eur = (amount: number) => ({ amount, currency: "EUR" });

/** An order as the confirmation page reads it (`order.graphql`): two lines, a voucher, delivery. */
function order(overrides: Partial<PurchaseOrder> = {}): PurchaseOrder {
	return {
		number: "10012",
		channel: { slug: "sk-eur" },
		total: { gross: eur(225.41), tax: eur(41.97) },
		shippingPrice: { gross: eur(6.99), net: eur(5.68) },
		voucherCode: "ZIMA10",
		voucher: { code: "ZIMA10" },
		deliveryMethod: { metadata: [] },
		userEmail: "Jan.Novak@Example.sk ",
		billingAddress: { phone: "+421900123456" },
		shippingAddress: { phone: "+421900999999" },
		lines: [
			{
				quantity: 1,
				productName: "Snehové reťaze SnowDrive Pilot-Pro",
				variantName: "Pilot-Pro 9 mm, 225/45 R17",
				productVariantId: "UHJvZHVjdFZhcmlhbnQ6MjE1",
				unitPrice: { gross: eur(150), net: eur(121.95) },
				variant: {
					id: "UHJvZHVjdFZhcmlhbnQ6MjE1",
					product: {
						category: { name: "Snehové reťaze" },
						attributes: [
							{ attribute: { externalReference: "cfm:attribute:color" }, values: [{ name: "Čierna" }] },
							{
								attribute: { externalReference: "cfm:attribute:manufacturer" },
								values: [{ name: "SnowDrive" }],
							},
						],
					},
				},
			},
			{
				quantity: 2,
				productName: "Adaptér Peruzzo PZ-859",
				variantName: "Adaptér Peruzzo PZ-859",
				productVariantId: "UHJvZHVjdFZhcmlhbnQ6NDI2",
				unitPrice: { gross: eur(34.21), net: eur(27.81) },
				variant: { id: "UHJvZHVjdFZhcmlhbnQ6NDI2", product: { category: null, attributes: [] } },
			},
		],
		...overrides,
	};
}

describe("buildPurchaseEvent", () => {
	it("states the order as GA4 wants it: net value without tax and shipping, feed ids", () => {
		expect(buildPurchaseEvent(order())).toEqual({
			event: "purchase",
			feed_country: "SK",
			feed_language: "sk",
			ecommerce: {
				transaction_id: "10012",
				// 121.95 + 2 × 27.81, the sum of price × quantity (Google: no shipping, no tax)
				value: 177.57,
				tax: 41.97,
				shipping: 5.68,
				currency: "EUR",
				coupon: "ZIMA10",
				payment_type: "online",
				items: [
					{
						item_id: "UHJvZHVjdFZhcmlhbnQ6MjE1",
						item_name: "Snehové reťaze SnowDrive Pilot-Pro",
						item_brand: "SnowDrive",
						item_category: "Snehové reťaze",
						item_variant: "Pilot-Pro 9 mm, 225/45 R17",
						price: 121.95,
						quantity: 1,
						index: 0,
					},
					{
						item_id: "UHJvZHVjdFZhcmlhbnQ6NDI2",
						item_name: "Adaptér Peruzzo PZ-859",
						price: 27.81,
						quantity: 2,
						index: 1,
					},
				],
			},
		});
	});

	it("uses the Merchant feed id, the Saleor variant id, never a SKU", () => {
		const event = buildPurchaseEvent(order())!;
		for (const item of event.ecommerce.items) {
			expect(atob(item.item_id)).toMatch(/^ProductVariant:\d+$/);
		}
	});

	it("keeps the feed id of a line whose variant Saleor no longer returns", () => {
		const base = order();
		const event = buildPurchaseEvent({ ...base, lines: [{ ...base.lines[0]!, variant: null }] })!;
		expect(event.ecommerce.items[0]).toMatchObject({
			item_id: "UHJvZHVjdFZhcmlhbnQ6MjE1",
			price: 121.95,
		});
	});

	it("marks cash on delivery, whose fee is in shipping and not in value", () => {
		const event = buildPurchaseEvent(
			order({
				deliveryMethod: { metadata: [{ key: "maky_cod_for", value: "U2hpcHBpbmdNZXRob2Q6Mg==" }] },
				shippingPrice: { gross: eur(9.99), net: eur(8.12) },
			}),
		)!;
		expect(event.ecommerce.payment_type).toBe("cash_on_delivery");
		expect(event.ecommerce.shipping).toBe(8.12);
		expect(event.ecommerce.value).toBe(177.57);
	});

	it("gives a reverse-charge company order tax 0 and the same net value", () => {
		const base = order();
		const event = buildPurchaseEvent({
			...base,
			total: { gross: eur(183.25), tax: eur(0) },
			lines: base.lines.map((line) => ({
				...line,
				unitPrice: { gross: line.unitPrice.net!, net: line.unitPrice.net },
			})),
		})!;
		expect(event.ecommerce.tax).toBe(0);
		expect(event.ecommerce.value).toBe(177.57);
	});

	it("names the market's feed country and language, Austria and Canada included", () => {
		const at = buildPurchaseEvent(order({ channel: { slug: "at-eur" } }))!;
		expect([at.feed_country, at.feed_language]).toEqual(["AT", "de"]);
		const huf = (amount: number) => ({ amount, currency: "HUF" });
		const base = order();
		const hu = buildPurchaseEvent({
			...base,
			channel: { slug: "hu-huf" },
			total: { gross: huf(62990), tax: huf(13392) },
			shippingPrice: { gross: huf(2990), net: huf(2354) },
			lines: [{ ...base.lines[1]!, quantity: 1, unitPrice: { gross: huf(60000), net: huf(47244) } }],
		})!;
		expect(hu).toMatchObject({
			feed_country: "HU",
			feed_language: "hu",
			ecommerce: { currency: "HUF", value: 47244 },
		});
		const ca = buildPurchaseEvent(order({ channel: { slug: "ca-cad" } }))!;
		expect([ca.feed_country, ca.feed_language]).toEqual(["CA", "en"]);
	});

	it("leaves out an empty coupon and rounds away float tails", () => {
		const base = order();
		const event = buildPurchaseEvent({
			...base,
			voucherCode: null,
			voucher: null,
			lines: [{ ...base.lines[1]!, quantity: 3, unitPrice: { gross: eur(0.1), net: eur(0.1) } }],
		})!;
		expect(event.ecommerce).not.toHaveProperty("coupon");
		expect(event.ecommerce.value).toBe(0.3);
	});

	it("measures nothing rather than a wrong number when a line has no net price or another currency", () => {
		const base = order();
		expect(
			buildPurchaseEvent({
				...base,
				lines: [{ ...base.lines[0]!, unitPrice: { gross: eur(150), net: null } }],
			}),
		).toBeNull();
		expect(
			buildPurchaseEvent({
				...base,
				lines: [
					{ ...base.lines[0]!, unitPrice: { gross: eur(150), net: { amount: 3000, currency: "CZK" } } },
				],
			}),
		).toBeNull();
	});

	it("carries no name, e-mail, phone or address", () => {
		const text = JSON.stringify(buildPurchaseEvent(order()));
		expect(text).not.toMatch(/novak|example|421900/i);
	});
});

function memoryStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value),
		removeItem: (key: string) => void data.delete(key),
		data,
	};
}

// Made now: a choice counts for twelve months (`lib/consent/stored-consent.ts`), so a fixed old time would make these
// fixtures expire.
const madeNow = Date.now();
const granted = JSON.stringify({
	v: 1,
	ts: madeNow,
	consent: {
		analytics_storage: "granted",
		ad_storage: "granted",
		ad_user_data: "granted",
		ad_personalization: "granted",
		personalization_storage: "granted",
	},
});
const analyticsOnly = JSON.stringify({
	v: 1,
	ts: madeNow,
	consent: {
		analytics_storage: "granted",
		ad_storage: "denied",
		ad_user_data: "denied",
		ad_personalization: "denied",
		personalization_storage: "denied",
	},
});

describe("purchase user data (enhanced conversions)", () => {
	it("is sent only with ad_user_data consent", async () => {
		expect(hasAdUserDataConsent(memoryStorage())).toBe(false);
		expect(hasAdUserDataConsent(memoryStorage({ "maky-consent": analyticsOnly }))).toBe(false);
		expect(hasAdUserDataConsent(memoryStorage({ "maky-consent": "{not json" }))).toBe(false);
		expect(hasAdUserDataConsent(null)).toBe(false);
		expect(hasAdUserDataConsent(memoryStorage({ "maky-consent": granted }))).toBe(true);
		expect(
			await purchaseUserData({ email: "a@b.sk" }, memoryStorage({ "maky-consent": analyticsOnly })),
		).toBeNull();
	});

	it("hashes Google's normalised e-mail and phone with SHA-256", async () => {
		expect(
			await purchaseUserData(
				{ email: " Jan.Novak@Example.SK", phone: "+421 900 123 456" },
				memoryStorage({ "maky-consent": granted }),
			),
		).toEqual({
			sha256_email_address: "2a8ec0a9f0a257169d6a355a3c68159bd7fdb8e865a27f7f36dc644f288f4e3f",
			sha256_phone_number: "0bd0a9af9829eb59a7a69b433a65f239efb0ef16ac289987e14affc6a622a469",
		});
	});

	it("normalises as Google does", () => {
		expect(normalizeEmail("Jan.Novak@GMAIL.com")).toBe("jannovak@gmail.com");
		expect(normalizeEmail("jan.novak@googlemail.com")).toBe("jannovak@googlemail.com");
		expect(normalizeEmail("jan.novak@example.sk")).toBe("jan.novak@example.sk");
		expect(normalizeEmail("no-at-sign")).toBeNull();
		expect(normalizePhone("+421 900 123 456")).toBe("+421900123456");
		expect(normalizePhone("0900 123 456")).toBeNull();
		expect(normalizePhone(null)).toBeNull();
	});
});

describe("pushPurchaseOnce", () => {
	function page(consent?: string) {
		const pushed: unknown[] = [];
		const tab = memoryStorage();
		return {
			pushed,
			tab,
			page: {
				tabStorage: tab,
				consentStorage: memoryStorage(consent ? { "maky-consent": consent } : {}),
				dataLayer: { push: (...items: unknown[]) => pushed.push(...items) },
			},
		};
	}

	const ORDER_ID = "T3JkZXI6MDFlOWE4YjItMDAwMC0wMDAwLTAwMDAtMDAwMDAwMDAwMDAx";

	it("pushes once for the order this tab has just placed, and not on a reload", async () => {
		const p = page();
		markOrderPlaced(ORDER_ID, p.tab);
		expect(await pushPurchaseOnce(ORDER_ID, order(), p.page)).toBe(true);
		expect(p.pushed).toHaveLength(2);
		expect(p.pushed[0]).toEqual({ ecommerce: null });
		expect(p.pushed[1]).toMatchObject({ event: "purchase", ecommerce: { transaction_id: "10012" } });
		expect(p.pushed[1]).not.toHaveProperty("user_data");

		// The same page again: a reload, a re-render, React's double effect.
		expect(await pushPurchaseOnce(ORDER_ID, order(), p.page)).toBe(false);
		expect(p.pushed).toHaveLength(2);
	});

	it("pushes nothing for a confirmation opened from the e-mail or another tab", async () => {
		const p = page();
		expect(await pushPurchaseOnce(ORDER_ID, order(), p.page)).toBe(false);
		markOrderPlaced("T3JkZXI6b3RoZXI=", p.tab);
		expect(await pushPurchaseOnce(ORDER_ID, order(), p.page)).toBe(false);
		expect(p.pushed).toHaveLength(0);
	});

	it("adds the hashed user data only with consent", async () => {
		const p = page(granted);
		markOrderPlaced(ORDER_ID, p.tab);
		await pushPurchaseOnce(ORDER_ID, order(), p.page);
		expect(p.pushed[1]).toMatchObject({
			user_data: {
				sha256_email_address: "2a8ec0a9f0a257169d6a355a3c68159bd7fdb8e865a27f7f36dc644f288f4e3f",
				sha256_phone_number: "0bd0a9af9829eb59a7a69b433a65f239efb0ef16ac289987e14affc6a622a469",
			},
		});
		expect(JSON.stringify(p.pushed)).not.toMatch(/novak|example\.sk|\+421/i);
	});

	it("takes the mark even when the order cannot be measured, so a reload does not try again", async () => {
		const p = page();
		markOrderPlaced(ORDER_ID, p.tab);
		const base = order();
		const broken = { ...base, lines: [{ ...base.lines[0]!, unitPrice: { gross: eur(1), net: null } }] };
		expect(await pushPurchaseOnce(ORDER_ID, broken, p.page)).toBe(false);
		expect(p.tab.data.has(ORDER_PLACED_KEY)).toBe(false);
		expect(p.pushed).toHaveLength(0);
	});

	it("survives storage that refuses to work", () => {
		const refusing = {
			getItem: () => {
				throw new Error("SecurityError");
			},
			setItem: () => {
				throw new Error("QuotaExceededError");
			},
			removeItem: () => undefined,
		};
		expect(() => markOrderPlaced(ORDER_ID, refusing)).not.toThrow();
		expect(takeOrderPlaced(ORDER_ID, refusing)).toBe(false);
		expect(takeOrderPlaced(ORDER_ID, null)).toBe(false);
	});
});

// Type check: the fixture is what the builder reads.
const _input: PurchaseOrderInput = order();
void _input;
