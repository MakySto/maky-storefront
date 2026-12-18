import { describe, expect, it } from "vitest";
import { paymentCoverageNotice, shouldShowPaymentMethodArea } from "./should-show-payment-method-area";

const freeCheckout = {
	chargeStatus: "NONE" as const,
	authorizeStatus: "FULL" as const,
	totalPrice: { gross: { amount: 0, currency: "USD" }, tax: { amount: 0, currency: "USD" } },
	subtotalPrice: { gross: { amount: 10, currency: "USD" }, tax: { amount: 0, currency: "USD" } },
	discount: { amount: 10, currency: "USD" },
};

const paidAuthorizedCheckout = {
	chargeStatus: "NONE" as const,
	authorizeStatus: "FULL" as const,
	totalPrice: { gross: { amount: 10, currency: "USD" }, tax: { amount: 0, currency: "USD" } },
	subtotalPrice: { gross: { amount: 10, currency: "USD" }, tax: { amount: 0, currency: "USD" } },
	discount: null,
};

const unpaidCheckout = {
	chargeStatus: "NONE" as const,
	authorizeStatus: "NONE" as const,
	totalPrice: { gross: { amount: 10, currency: "USD" }, tax: { amount: 0, currency: "USD" } },
	subtotalPrice: { gross: { amount: 10, currency: "USD" }, tax: { amount: 0, currency: "USD" } },
	discount: null,
};

describe("shouldShowPaymentMethodArea", () => {
	it("hides paid checkout UI when payment is already authorized", () => {
		expect(shouldShowPaymentMethodArea(paidAuthorizedCheckout)).toBe(false);
	});

	it("keeps free-order UI visible when authorizeStatus is FULL on $0 totals", () => {
		expect(shouldShowPaymentMethodArea(freeCheckout)).toBe(true);
	});

	it("hides payment methods on partial or inconsistent payment data", () => {
		expect(shouldShowPaymentMethodArea({ ...unpaidCheckout, authorizeStatus: "PARTIAL" })).toBe(false);
		expect(shouldShowPaymentMethodArea({ ...unpaidCheckout, chargeStatus: "PARTIAL" })).toBe(false);
	});

	it("shows payment UI for unpaid checkouts", () => {
		expect(shouldShowPaymentMethodArea(unpaidCheckout)).toBe(true);
	});
});

describe("payment recovery guidance", () => {
	it.each([
		["PARTIAL", "NONE", false, "partialCoverage"],
		["PARTIAL", "PARTIAL", false, "partialCoverage"],
		["PARTIAL", "PARTIAL", true, "partialCoverage"],
		["FULL", "NONE", true, "coveredCod"],
		["FULL", "FULL", false, null],
		["NONE", "FULL", false, "verificationUnavailable"],
		["PARTIAL", "FULL", true, "verificationUnavailable"],
		["NONE", "NONE", false, null],
	] as const)("authorization %s, charge %s and COD %s", (authorizeStatus, chargeStatus, cod, expected) => {
		const quote = { ...paidAuthorizedCheckout, authorizeStatus, chargeStatus };
		expect(paymentCoverageNotice(quote, cod)).toBe(expected);
		if (expected) expect(shouldShowPaymentMethodArea(quote)).toBe(false);
	});
	it("does not mistake a fully discounted order for a card payment", () => {
		expect(paymentCoverageNotice(freeCheckout, true)).toBeNull();
	});
});
