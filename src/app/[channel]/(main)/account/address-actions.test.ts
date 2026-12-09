import { beforeEach, describe, expect, it, vi } from "vitest";
import enCA from "@/i18n/messages/en-CA.json";

const mocks = vi.hoisted(() => ({
	executeAuthenticatedGraphQL: vi.fn(),
	executePublicGraphQL: vi.fn(),
}));

vi.mock("@/lib/graphql", () => ({
	executeAuthenticatedGraphQL: mocks.executeAuthenticatedGraphQL,
	executePublicGraphQL: mocks.executePublicGraphQL,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

/** The real Canadian English texts, with `{name}` filled in, so the test reads what the customer would. */
function lookup(key: string): unknown {
	return key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], enCA);
}
vi.mock("next-intl/server", () => ({
	getTranslations: async () => (key: string, values?: Record<string, string>) => {
		const template = lookup(key);
		if (typeof template !== "string") return key;
		return template.replace(/\{(\w+)\}/g, (_, name: string) => values?.[name] ?? `{${name}}`);
	},
}));

import { createAddress, updateAddress } from "./actions";

function form(fields: Record<string, string>): FormData {
	const data = new FormData();
	for (const [name, value] of Object.entries(fields)) data.set(name, value);
	return data;
}

const QUEBEC_CODE_IN_BC = {
	firstName: "Test",
	lastName: "Pokladna",
	streetAddress1: "123 Test Street",
	city: "Vancouver",
	postalCode: "h9z-6y1",
	countryArea: "BC",
	country: "CA",
	locale: "en-CA",
};

// What Saleor 3.23.31 answers for Canada and British Columbia: the country's pattern, then the province's prefix.
const BC_RULES = {
	ok: true,
	data: {
		addressValidationRules: {
			postalCodeMatchers: ["^[ABCEGHJKLMNPRSTVXY]\\d[ABCEGHJ-NPRSTV-Z] ?\\d[ABCEGHJ-NPRSTV-Z]\\d$", "^V"],
			postalCodeExamples: ["V8X 3X4"],
			countryAreaChoices: [
				{ raw: "BC", verbose: "British Columbia" },
				{ raw: "BC", verbose: "Colombie-Britannique" },
			],
		},
	},
};

describe("address book: a refused postal code", () => {
	beforeEach(() => {
		mocks.executeAuthenticatedGraphQL.mockReset();
		mocks.executePublicGraphQL.mockReset();
	});

	it("says which province the code is not in, as the checkout does", async () => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValue({
			ok: true,
			data: {
				accountAddressCreate: {
					errors: [
						{ field: "postalCode", code: "INVALID", message: "This value is not valid for the address." },
					],
				},
			},
		});
		mocks.executePublicGraphQL.mockResolvedValue(BC_RULES);

		const result = await createAddress(form(QUEBEC_CODE_IN_BC));

		expect(result).toMatchObject({
			success: false,
			field: "postalCode",
			code: "INVALID",
			message:
				"Postal code H9Z 6Y1 is not used in British Columbia. Postal codes there look like V8X 3X4. Please check the postal code or choose the province or territory it belongs to.",
		});
		// The code went to Saleor already in its written shape, and the rules were read for the chosen province.
		expect(mocks.executeAuthenticatedGraphQL.mock.calls[0]?.[1]).toMatchObject({
			variables: { input: { postalCode: "H9Z 6Y1", countryArea: "BC", country: "CA" } },
		});
		expect(mocks.executePublicGraphQL.mock.calls[0]?.[1]).toMatchObject({
			variables: { countryCode: "CA", countryArea: "BC" },
		});
	});

	it("explains an edited address the same way", async () => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValue({
			ok: true,
			data: { accountAddressUpdate: { errors: [{ field: "postalCode", code: "INVALID", message: "x" }] } },
		});
		mocks.executePublicGraphQL.mockResolvedValue(BC_RULES);

		const result = await updateAddress(form({ ...QUEBEC_CODE_IN_BC, id: "QWRkcmVzczox" }));

		expect(result.success).toBe(false);
		expect(!result.success && result.message).toMatch(
			/^Postal code H9Z 6Y1 is not used in British Columbia\./,
		);
	});

	it("reads no rules and writes no message for a refusal of another field", async () => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValue({
			ok: true,
			data: { accountAddressCreate: { errors: [{ field: "city", code: "INVALID", message: "x" }] } },
		});

		const result = await createAddress(form(QUEBEC_CODE_IN_BC));

		expect(result).toEqual({ success: false, error: "x", code: "INVALID", field: "city" });
		expect(mocks.executePublicGraphQL).not.toHaveBeenCalled();
	});
});
