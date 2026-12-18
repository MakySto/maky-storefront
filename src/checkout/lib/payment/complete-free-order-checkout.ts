import { type AddressFragment, type CheckoutFragment } from "@/checkout/graphql";
import { type BillingAddressData } from "@/checkout/components/payment";
import { hasPaymentQuote, samePaymentTerms, paymentTerms } from "./payment-quote";
import { isCheckoutFreeOrder } from "@/checkout/lib/payment/checkout-pay-amount";
import { getCheckoutPaymentLibMessages } from "@/checkout/lib/payment/gateway-messages";
import { updateCheckoutBilling } from "@/checkout/lib/payment/update-billing";
import { finalizeCheckoutOrder } from "@/checkout/lib/payment/finalize-checkout-order";
import { type ServerCheckout } from "@/checkout/lib/checkout-types";

export type CompleteFreeOrderCheckoutParams = {
	checkout: CheckoutFragment;
	billingData: BillingAddressData;
	sameAsBilling: boolean;
	hasShippingAddress: boolean;
	shippingAddress: AddressFragment | null | undefined;
	userAddresses: ReadonlyArray<AddressFragment> | undefined;
	authenticated: boolean;
	/** Company purchase: keep the billing address saved in the Information step (see `updateCheckoutBilling`). */
	preserveBilling?: boolean;
	refreshCheckout: (options?: { updateState?: boolean }) => Promise<ServerCheckout | null>;
};

export type CompleteFreeOrderCheckoutResult =
	| { ok: true }
	| { ok: false; kind: "billing"; errors: Record<string, string>; focusField?: string }
	| { ok: false; kind: "complete"; error: string };

/** Billing sync + checkoutComplete for $0 totals (no PSP transaction). */
export async function completeFreeOrderCheckout({
	checkout,
	billingData,
	sameAsBilling,
	hasShippingAddress,
	shippingAddress,
	userAddresses,
	authenticated,
	preserveBilling,
	refreshCheckout,
}: CompleteFreeOrderCheckoutParams): Promise<CompleteFreeOrderCheckoutResult> {
	const billingResult = await updateCheckoutBilling({
		checkoutId: checkout.id,
		sameAsBilling,
		hasShippingAddress,
		billingData,
		shippingAddress,
		userAddresses,
		authenticated,
		preserveBilling,
	});

	if (!billingResult.ok) {
		return { ok: false, kind: "billing", errors: billingResult.errors, focusField: billingResult.focusField };
	}

	const checkoutToComplete = await refreshCheckout();
	if (!hasPaymentQuote(checkout, checkoutToComplete)) {
		return { ok: false, kind: "complete", error: getCheckoutPaymentLibMessages().totalsRefreshFailed };
	}

	// Re-verify the live total is still exactly $0 — billing/tax sync above can change it.
	// A now-positive total must go through the payment flow, not a bare checkoutComplete.
	if (!isCheckoutFreeOrder(checkoutToComplete)) {
		return {
			ok: false,
			kind: "complete",
			error: getCheckoutPaymentLibMessages().freeOrderTotalChanged,
		};
	}

	if (!isCheckoutFreeOrder(checkout) || !samePaymentTerms(checkout, checkoutToComplete)) {
		return { ok: false, kind: "complete", error: getCheckoutPaymentLibMessages().orderUpdated };
	}

	const completeResult = await finalizeCheckoutOrder(checkoutToComplete.id, checkoutToComplete.channel.slug, {
		kind: "free",
		terms: paymentTerms(checkout),
	});

	if (!completeResult.ok) {
		// The zero-total preflight (company tax state) answered with a new quote: show it, so the next click is a
		// decision about the current total — or the paid flow, if the total is no longer zero.
		if (completeResult.code === "TOTAL_CHANGED" || completeResult.code === "B2B_CONTEXT_CHANGED") {
			await refreshCheckout();
		}
		return { ok: false, kind: "complete", error: completeResult.error };
	}

	return { ok: true };
}
