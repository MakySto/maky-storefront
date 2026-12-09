import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({
	useTranslations: () => (key: string) => key,
	useLocale: () => "en-CA",
}));

import { AddressFields } from "./address-form-fields";

/**
 * The province list of the real form, rendered with Saleor's Canadian answer: every province with two names came twice
 * ("British Columbia" and "Colombie-Britannique", seen live on 2026-12-09). The form shows each code once.
 */
describe("the province field of the checkout address form", () => {
	it("offers each Canadian province once, by its English name", () => {
		const html = renderToStaticMarkup(
			createElement(AddressFields, {
				orderedFields: ["countryArea"],
				getFieldLabel: () => "Province",
				isRequiredField: () => true,
				formData: { countryArea: "" },
				errors: {},
				onFieldChange: () => undefined,
				countryCode: "CA",
				countryAreaChoices: [
					{ raw: "BC", verbose: "British Columbia" },
					{ raw: "BC", verbose: "Colombie-Britannique" },
					{ raw: "QC", verbose: "Quebec" },
					{ raw: "QC", verbose: "Québec" },
				],
			}),
		);
		const options = [...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map(
			([, value, label]) => `${value}=${label}`,
		);
		expect(options.filter((option) => !option.startsWith("="))).toEqual(["BC=British Columbia", "QC=Quebec"]);
	});
});
