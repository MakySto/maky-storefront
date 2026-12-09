import "server-only";

import { getTranslations } from "next-intl/server";

import {
	AddressPostalCodeRulesDocument,
	type AddressPostalCodeRulesQuery,
	type AddressPostalCodeRulesQueryVariables,
	type CountryCode,
} from "@/checkout/graphql";
import {
	hasPostalCodeRefusal,
	localizeAddressErrors,
	type AddressErrorLike,
} from "@/checkout/lib/address-errors";
import { countryAreaName } from "@/checkout/lib/country-area-options";
import { explainPostalCodeRefusal } from "@/checkout/lib/postal-code";
import { resolveFallbackLocale } from "@/checkout/lib/server/resolve-fallback-locale";
import { toTypedDocument } from "@/checkout/lib/server/to-typed-document";
import { executePublicGraphQL } from "@/lib/graphql";

/*
 * Saleor's English address errors in the customer's language, for the checkout (`checkout/lib/actions.ts`) and the
 * address book of the account (`account/actions.ts`): one text for one refusal wherever the address is typed.
 */

const postalCodeRulesDoc = toTypedDocument<AddressPostalCodeRulesQuery, AddressPostalCodeRulesQueryVariables>(
	AddressPostalCodeRulesDocument,
);

export async function addressTranslator(localeSlug?: string) {
	const locale = await resolveFallbackLocale(localeSlug);
	const translate = await getTranslations({ locale });
	return { locale, t: (key: string, values?: Record<string, string>) => translate(key, values) };
}

/** Saleor's English per-field address errors, replaced by our text in the customer's language (see `address-errors`). */
export async function translateAddressErrors<T extends AddressErrorLike>(
	errors: T[],
	address:
		| {
				country?: string | null;
				phone?: string | null;
				postalCode?: string | null;
				countryArea?: string | null;
		  }
		| null
		| undefined,
	localeSlug?: string,
): Promise<T[]> {
	const { locale, t } = await addressTranslator(localeSlug);
	// Only a refused postal code costs the second read: Saleor's rules for the country and the chosen province.
	// They give an example the customer could type there, and tell a code of another province (Canada, the USA,
	// Italy and Spain tie codes to provinces) from a badly written one.
	let postalCodeExample: string | null = null;
	let postalCodeWrongArea: { postalCode: string; area: string; example: string | null } | null = null;
	let postalCodeRulesRead = false;
	if (address?.country && hasPostalCodeRefusal(errors)) {
		const countryArea = address.countryArea?.trim() || null;
		const rules = await executePublicGraphQL(postalCodeRulesDoc, {
			variables: { countryCode: address.country as CountryCode, countryArea },
			cache: "no-cache",
		});
		const data = rules.ok ? rules.data.addressValidationRules : null;
		if (data) {
			postalCodeRulesRead = true;
			const refusal = explainPostalCodeRefusal(address.postalCode, {
				matchers: data.postalCodeMatchers,
				examples: data.postalCodeExamples,
			});
			postalCodeExample = refusal.example;
			if (refusal.kind === "wrongArea" && countryArea && address.postalCode) {
				postalCodeWrongArea = {
					postalCode: address.postalCode.trim(),
					// The name the province list shows, not whichever of Saleor's names for it came first.
					area: countryAreaName(address.country, data.countryAreaChoices, countryArea, locale) || countryArea,
					example: refusal.example,
				};
			}
		}
	}
	return (
		localizeAddressErrors(errors, {
			t,
			locale,
			address,
			postalCodeExample,
			postalCodeWrongArea,
			postalCodeRulesRead,
		}) ?? errors
	);
}
