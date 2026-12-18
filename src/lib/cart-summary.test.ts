import { describe, expect, it } from "vitest";

import { cartShippingState, cartSummary, type CartSummaryCheckout } from "./cart-summary";

const money = (amount: number) => ({ gross: { amount } });
const line = (unit: number, quantity: number, total: number) => ({
	quantity,
	totalPrice: money(total),
	variant: { pricing: { price: money(unit) } },
});

/** A cart of two lines at 100 and 2 × 55,49 = 310,98 in goods. */
const cart = (over: Partial<CartSummaryCheckout>): CartSummaryCheckout => ({
	subtotalPrice: money(210.98),
	shippingPrice: money(0),
	totalPrice: money(210.98),
	voucherCode: null,
	discount: null,
	giftCards: [],
	lines: [line(100, 1, 100), line(55.49, 2, 110.98)],
	...over,
});

describe("cartSummary", () => {
	it("leaves a cart without a code as Saleor sent it", () => {
		expect(cartSummary(cart({}))).toEqual({
			subtotal: 210.98,
			discount: 0,
			giftCard: 0,
			appliedDiscount: 0,
			lineTotals: [100, 110.98],
			voucherCode: null,
			shippingState: "pending",
		});
	});

	// Saleor sends the lines and the subtotal already reduced by a code on the goods (measured 2026-11-16).
	it("gives a discount code a row of its own and the lines their own prices", () => {
		const summary = cartSummary(
			cart({
				voucherCode: "ZIMA10",
				discount: { amount: 21.1, currency: "EUR" },
				subtotalPrice: money(189.88),
				totalPrice: money(189.88),
				lines: [line(100, 1, 90), line(55.49, 2, 99.88)],
			}),
		);
		expect(summary).toMatchObject({
			subtotal: 210.98,
			discount: 21.1,
			giftCard: 0,
			lineTotals: [100, 110.98],
			voucherCode: "ZIMA10",
		});
		// The rows add up to what the customer pays.
		expect(summary.subtotal - summary.discount).toBeCloseTo(189.88, 2);
	});

	it("gives a gift card a row of its own: the total alone is lower", () => {
		const summary = cartSummary(
			cart({
				totalPrice: money(160.98),
				giftCards: [{ id: "card-1", displayCode: "AB12", currentBalance: { amount: 50, currency: "EUR" } }],
			}),
		);
		expect(summary).toMatchObject({ subtotal: 210.98, discount: 0, giftCard: 50, lineTotals: [100, 110.98] });
	});

	it("states a discount it cannot take out of the rows instead of taking it off twice", () => {
		// A line without a catalogue price: where the code went cannot be proved.
		const summary = cartSummary(
			cart({
				voucherCode: "ZIMA10",
				discount: { amount: 21.1, currency: "EUR" },
				subtotalPrice: money(189.88),
				totalPrice: money(189.88),
				lines: [{ quantity: 1, totalPrice: money(90), variant: { pricing: null } }, line(55.49, 2, 99.88)],
			}),
		);
		expect(summary).toMatchObject({
			subtotal: 189.88,
			discount: 0,
			appliedDiscount: 21.1,
			lineTotals: [90, 99.88],
		});
	});
});

describe("cartShippingState", () => {
	it("does not read a price of 0 as a delivery that is still to be chosen", () => {
		// Nothing chosen yet: the price is 0 because there is no delivery.
		expect(cartShippingState(cart({ isShippingRequired: true, deliveryMethod: null }))).toBe("pending");
		// Personal pick-up, or a delivery a voucher made free: chosen, and it costs nothing.
		expect(cartShippingState(cart({ isShippingRequired: true, deliveryMethod: { id: "pickup" } }))).toBe(
			"chosen",
		);
		expect(cartShippingState(cart({ shippingPrice: money(5.9), deliveryMethod: { id: "courier" } }))).toBe(
			"chosen",
		);
		// Goods that are not shipped have no delivery to choose.
		expect(cartShippingState(cart({ isShippingRequired: false, deliveryMethod: null }))).toBe("notRequired");
	});

	it("falls back to the price for a cart read without the two fields", () => {
		expect(cartShippingState(cart({}))).toBe("pending");
		expect(cartShippingState(cart({ shippingPrice: money(5.9) }))).toBe("chosen");
		expect(cartSummary(cart({ isShippingRequired: false })).shippingState).toBe("notRequired");
	});
});
