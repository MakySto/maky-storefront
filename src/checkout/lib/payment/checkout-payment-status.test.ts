import { describe, expect, it } from "vitest";
import {
	canCallCheckoutComplete,
	getCheckoutPaymentCoverage,
	isCheckoutReadyToComplete,
} from "./checkout-payment-status";

describe("isCheckoutReadyToComplete", () => {
	it("is true when authorizeStatus is FULL (capture not required)", () => {
		expect(isCheckoutReadyToComplete({ authorizeStatus: "FULL" })).toBe(true);
	});

	it("is false when authorizeStatus is not FULL", () => {
		expect(isCheckoutReadyToComplete({ authorizeStatus: "PARTIAL" })).toBe(false);
		expect(isCheckoutReadyToComplete({ authorizeStatus: "NONE" })).toBe(false);
	});
});

describe("getCheckoutPaymentCoverage", () => {
	it.each(["FULL", "NONE", "PARTIAL", "OVERCHARGED"] as const)(
		"allows completion with full coverage and %s charges without claiming a settled payment",
		(chargeStatus) => {
			expect(getCheckoutPaymentCoverage({ authorizeStatus: "FULL", chargeStatus })).toBe("covered");
		},
	);

	it("permits a new payment only when both statuses are empty", () => {
		expect(getCheckoutPaymentCoverage({ authorizeStatus: "NONE", chargeStatus: "NONE" })).toBe("none");
		expect(getCheckoutPaymentCoverage({ authorizeStatus: "PARTIAL", chargeStatus: "NONE" })).toBe(
			"uncertain",
		);
		expect(getCheckoutPaymentCoverage({ authorizeStatus: "NONE", chargeStatus: "PARTIAL" })).toBe(
			"uncertain",
		);
		expect(getCheckoutPaymentCoverage({ authorizeStatus: "NONE", chargeStatus: "FULL" })).toBe("uncertain");
	});
});

describe("canCallCheckoutComplete", () => {
	it("matches isCheckoutReadyToComplete", () => {
		expect(canCallCheckoutComplete({ authorizeStatus: "FULL" })).toBe(true);
	});
});
