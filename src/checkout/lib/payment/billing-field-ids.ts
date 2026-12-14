/**
 * The ids of the billing address inputs, in one place for the form that draws them and for the code that takes
 * the customer to the one Saleor refused.
 *
 * The form's inputs have an id and no `name`. Until 2026-12-14 a refused billing address looked the input up by
 * `[name="postalCode"]`, found nothing and focused nothing: the message appeared under a field that could be off
 * the screen, above a pay button that seemed to do nothing.
 */

/** The prefix `AddressFields` gives the billing form's inputs (`billing-address-section`). */
export const BILLING_FIELD_ID_PREFIX = "billing-";

/** The id of the billing form's country select. */
export const BILLING_COUNTRY_FIELD_ID = `${BILLING_FIELD_ID_PREFIX}country`;

/** The id of the input a billing error belongs to. Saleor names the country `country`, the form `countryCode`. */
export function billingFieldId(field: string): string {
	return field === "country" || field === "countryCode"
		? BILLING_COUNTRY_FIELD_ID
		: `${BILLING_FIELD_ID_PREFIX}${field}`;
}

/** The ids of the inputs that have an error, for `focusFirstInvalidField`. */
export function billingErrorFieldIds(errors: Readonly<Record<string, string>>): string[] {
	return Object.keys(errors).map(billingFieldId);
}
