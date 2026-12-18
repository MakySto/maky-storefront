import { type StripeError } from "@stripe/stripe-js";
import { type CheckoutFragment } from "@/checkout/graphql";
import { getCheckoutTransport } from "@/checkout/lib/checkout-transport";
import { isCheckoutReadyToComplete } from "@/checkout/lib/payment/checkout-payment-status";
import { getCheckoutPayAmount } from "@/checkout/lib/payment/checkout-pay-amount";
import { rethrowNextInternalError } from "@/checkout/lib/rethrow-next-internal-error";

/** A connection error can arrive after the issuer accepted the authorization. */
export function isUncertainConfirmation(error: StripeError): boolean {
	const status = error.payment_intent?.status;
	if (status === "canceled" || status === "requires_payment_method") return false;
	if (status === "succeeded" || status === "processing" || status === "requires_capture") return true;
	return (
		error.type === "api_connection_error" || error.type === "api_error" || error.type === "idempotency_error"
	);
}

type StripeOutcome = { kind: "authorized"; checkout: CheckoutFragment } | { kind: "declined" | "unknown" };

/**
 * Reconcile just the existing transaction. A lost process response does not imply a
 * decline. The checkout can already have been updated independently by the webhook.
 */
export async function reconcileStripeAttempt(
	checkoutId: string,
	transactionId: string | null,
	refresh: () => Promise<CheckoutFragment | null>,
): Promise<StripeOutcome> {
	let declined = false;
	if (transactionId) {
		try {
			const result = await getCheckoutTransport().processTransaction({ id: transactionId });
			if (result.ok && result.data.transaction?.id === transactionId) {
				const type = result.data.transactionEvent?.type;
				declined = type === "AUTHORIZATION_FAILURE" || type === "CHARGE_FAILURE";
			}
		} catch (error) {
			rethrowNextInternalError(error);
		}
	}
	try {
		const checkout = await refresh();
		if (checkout?.id === checkoutId) {
			if (isCheckoutReadyToComplete(checkout) && (getCheckoutPayAmount(checkout) ?? 0) > 0) {
				return { kind: "authorized", checkout };
			}
			if (declined && checkout.authorizeStatus === "NONE" && checkout.chargeStatus === "NONE") {
				return { kind: "declined" };
			}
		}
	} catch (error) {
		rethrowNextInternalError(error);
	}
	return { kind: "unknown" };
}
