import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
	BILLING_COUNTRY_FIELD_ID,
	BILLING_FIELD_ID_PREFIX,
	billingErrorFieldIds,
	billingFieldId,
} from "./billing-field-ids";

describe("billing field ids", () => {
	it("names the input of a refused field the way the billing form draws it", () => {
		expect(billingFieldId("postalCode")).toBe("billing-postalCode");
		expect(billingFieldId("streetAddress1")).toBe("billing-streetAddress1");
	});

	it("takes Saleor's `country` and the form's `countryCode` to the one country select", () => {
		expect(billingFieldId("country")).toBe(BILLING_COUNTRY_FIELD_ID);
		expect(billingFieldId("countryCode")).toBe(BILLING_COUNTRY_FIELD_ID);
	});

	it("lists every refused field, in the order Saleor gave them", () => {
		expect(billingErrorFieldIds({ postalCode: "x", city: "y" })).toEqual([
			"billing-postalCode",
			"billing-city",
		]);
		expect(billingErrorFieldIds({})).toEqual([]);
	});

	// The form and the lookup must not drift apart again: the form takes its ids from this module.
	it("is where the billing form takes its ids from", () => {
		const form = readFileSync(
			path.resolve(__dirname, "../../components/payment/billing-address-section.tsx"),
			"utf8",
		);
		expect(form).toContain("idPrefix={BILLING_FIELD_ID_PREFIX}");
		expect(form).toContain("id={BILLING_COUNTRY_FIELD_ID}");
		expect(form).not.toMatch(/idPrefix="billing-"|id="billing-country"/);
		expect(BILLING_FIELD_ID_PREFIX).toBe("billing-");
	});

	it("is what the payment step looks a refused field up by", () => {
		const hook = readFileSync(path.resolve(__dirname, "../../hooks/use-checkout-payment.ts"), "utf8");
		expect(hook).toContain("focusFirstInvalidField(billingErrorFieldIds(");
		expect(hook).not.toContain('[name="');
	});
});
