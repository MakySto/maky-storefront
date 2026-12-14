import { describe, expect, it } from "vitest";

import { checkoutGate, type CheckoutGateState } from "./checkout-gate";

const state = (over: Partial<CheckoutGateState>): CheckoutGateState => ({
	loadState: "ready",
	hasCheckout: false,
	lineCount: 0,
	waiting: false,
	...over,
});

describe("checkoutGate", () => {
	it("shows the steps of a checkout with something in it", () => {
		expect(checkoutGate(state({ hasCheckout: true, lineCount: 2 }))).toBe("steps");
	});

	it("asks the customer to try again when Saleor did not answer, and does not call the checkout lost", () => {
		expect(checkoutGate(state({ loadState: "error" }))).toBe("unavailable");
		// The sign-in still loading changes nothing about it.
		expect(checkoutGate(state({ loadState: "error", waiting: true }))).toBe("unavailable");
	});

	it("says an empty cart is empty", () => {
		expect(checkoutGate(state({ loadState: "empty" }))).toBe("empty");
		expect(checkoutGate(state({ loadState: "ready", hasCheckout: true, lineCount: 0 }))).toBe("empty");
	});

	it("says the same to a customer who opens the checkout without a cart", () => {
		expect(checkoutGate(state({ loadState: "none" }))).toBe("empty");
	});

	it("says not found only for a checkout that does not exist", () => {
		expect(checkoutGate(state({ loadState: "not_found" }))).toBe("not-found");
	});

	it("waits for a read in progress before calling a checkout that left the page lost", () => {
		expect(checkoutGate(state({ loadState: "ready", waiting: true }))).toBe("skeleton");
		expect(checkoutGate(state({ loadState: "ready" }))).toBe("not-found");
	});

	it("shows a checkout that a later read brought, whatever the first read said", () => {
		expect(checkoutGate(state({ loadState: "error", hasCheckout: true, lineCount: 1 }))).toBe("steps");
	});
});
