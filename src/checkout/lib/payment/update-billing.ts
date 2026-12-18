import { getAddressInputData } from "@/checkout/components/address-form/utils";
import { isCheckoutLockedCode, isTaxContextChangedCode } from "@/checkout/lib/b2b/contract";
import { type CountryCode, type AddressFragment } from "@/checkout/graphql";
import { getCheckoutTransport } from "@/checkout/lib/checkout-transport";
import { rethrowNextInternalError } from "@/checkout/lib/rethrow-next-internal-error";
import { getCheckoutPaymentLibMessages } from "@/checkout/lib/payment/gateway-messages";
import { getBillingAddressOptions } from "@/checkout/lib/billing-addresses";
import { getBillingSaveAddressFlag } from "@/checkout/lib/shipping-address-submit";
import { type BillingAddressData } from "@/checkout/components/payment";

export type BillingUpdateResult =
	| { ok: true }
	| {
			ok: false;
			errors: Record<string, string>;
			focusField?: string;
			/**
			 * A payment-process state, not an invalid address (zadanie 02, §4): `CHECKOUT_LOCKED` leads to the recovery
			 * UI without another write or a new intent, `B2B_CONTEXT_CHANGED` to a refreshed quote.
			 */
			code?: BillingStateCode;
	  };

export type BillingStateCode = "CHECKOUT_LOCKED" | "B2B_CONTEXT_CHANGED";

type UpdateBillingParams = {
	checkoutId: string;
	sameAsBilling: boolean;
	hasShippingAddress: boolean;
	billingData: BillingAddressData;
	shippingAddress: AddressFragment | null | undefined;
	userAddresses: ReadonlyArray<AddressFragment> | undefined;
	authenticated: boolean;
	/**
	 * The billing address on the checkout is authoritative and is NOT written again: a company purchase saved it in
	 * the Information step (company name included) and the B2B decision was made on it. Copying the delivery address
	 * here would replace the invoiced company with the delivery one.
	 */
	preserveBilling?: boolean;
};

/** The codes that make a failed billing write a payment-process state instead of a form error. */
function billingStateCodeOf(codes: ReadonlyArray<unknown>): BillingStateCode | null {
	if (codes.some(isCheckoutLockedCode)) return "CHECKOUT_LOCKED";
	if (codes.some(isTaxContextChangedCode)) return "B2B_CONTEXT_CHANGED";
	return null;
}

function stateFailure(code: BillingStateCode): BillingUpdateResult {
	const messages = getCheckoutPaymentLibMessages();
	return {
		ok: false,
		code,
		errors: { billing: code === "CHECKOUT_LOCKED" ? messages.checkoutLocked : messages.orderUpdated },
	};
}

/** Persists billing address on checkout before payment. */
export async function updateCheckoutBilling(params: UpdateBillingParams): Promise<BillingUpdateResult> {
	try {
		return await saveBilling(params);
	} catch (error) {
		rethrowNextInternalError(error);
		// The billing action may lose its reply before a payment or order has even begun.
		return { ok: false, errors: { billing: getCheckoutPaymentLibMessages().billingSaveFailed } };
	}
}

async function saveBilling(params: UpdateBillingParams): Promise<BillingUpdateResult> {
	const {
		checkoutId,
		sameAsBilling,
		hasShippingAddress,
		billingData,
		shippingAddress,
		userAddresses,
		authenticated,
		preserveBilling,
	} = params;

	if (preserveBilling) {
		return { ok: true };
	}

	const needsBillingForm = !sameAsBilling || !hasShippingAddress;

	if (needsBillingForm) {
		let addressInput;

		const billingAddressOptions = getBillingAddressOptions([...(userAddresses ?? [])], shippingAddress);
		if (billingData.selectedAddressId && billingAddressOptions.length > 0) {
			const selectedAddress = billingAddressOptions.find((addr) => addr.id === billingData.selectedAddressId);
			if (selectedAddress) {
				addressInput = getAddressInputData({
					firstName: selectedAddress.firstName || "",
					lastName: selectedAddress.lastName || "",
					streetAddress1: selectedAddress.streetAddress1 || "",
					streetAddress2: selectedAddress.streetAddress2 || "",
					companyName: selectedAddress.companyName || "",
					city: selectedAddress.city || "",
					postalCode: selectedAddress.postalCode || "",
					countryArea: selectedAddress.countryArea || "",
					phone: selectedAddress.phone || "",
					countryCode: selectedAddress.country?.code as CountryCode,
				});
			}
		}

		if (!addressInput) {
			addressInput = getAddressInputData({
				...billingData.formData,
				countryCode: billingData.countryCode,
			});
		}

		const savedAddressIds = new Set((userAddresses ?? []).map((a) => a.id));
		const saveAddress = getBillingSaveAddressFlag({
			isAuthenticated: authenticated,
			selectedAddressId: billingData.selectedAddressId ?? null,
			savedAddressIds,
		});

		const result = await getCheckoutTransport().updateBillingAddress({
			checkoutId,
			billingAddress: addressInput,
			saveAddress,
		});

		if (!result.ok) {
			const messages = getCheckoutPaymentLibMessages();
			const stateCode = billingStateCodeOf((result.fieldErrors ?? []).map((error) => error.code));
			if (stateCode) {
				return stateFailure(stateCode);
			}
			if (result.fieldErrors?.length) {
				const errorMap: Record<string, string> = {};
				result.fieldErrors.forEach((err) => {
					const field = err.field || "streetAddress1";
					// err.message is Saleor's raw (English) API text when present — pass-through
					// tracked as a known i18n gap; only the empty-message fallback is localized.
					errorMap[field] = err.message || messages.invalidValue;
				});
				return { ok: false, errors: errorMap, focusField: Object.keys(errorMap)[0] };
			}
			return { ok: false, errors: { billing: result.error ?? messages.billingSaveFailed } };
		}

		return { ok: true };
	}

	if (shippingAddress) {
		const addressInput = getAddressInputData({
			firstName: shippingAddress.firstName || "",
			lastName: shippingAddress.lastName || "",
			streetAddress1: shippingAddress.streetAddress1 || "",
			streetAddress2: shippingAddress.streetAddress2 || "",
			companyName: shippingAddress.companyName || "",
			city: shippingAddress.city || "",
			postalCode: shippingAddress.postalCode || "",
			countryArea: shippingAddress.countryArea || "",
			phone: shippingAddress.phone || "",
			countryCode: shippingAddress.country?.code as CountryCode,
		});

		const result = await getCheckoutTransport().updateBillingAddress({
			checkoutId,
			billingAddress: addressInput,
			saveAddress: false,
		});

		if (!result.ok) {
			const stateCode = billingStateCodeOf((result.fieldErrors ?? []).map((error) => error.code));
			if (stateCode) {
				return stateFailure(stateCode);
			}
			return {
				ok: false,
				errors: { billing: result.error ?? getCheckoutPaymentLibMessages().billingSaveFailed },
			};
		}
	}

	return { ok: true };
}
