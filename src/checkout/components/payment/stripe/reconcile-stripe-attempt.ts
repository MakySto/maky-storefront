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
	// Authentication can still be open in a bank app. Require verification if the intent
	// is not in one of the explicit retryable states above.
	if (status) return true;
	return (
		error.type === "api_connection_error" || error.type === "api_error" || error.type === "idempotency_error"
	);
}

/**
 * What the payment app says about the one transaction, as the Saleor Stripe app documents its answers to
 * `transactionProcess` (docs.saleor.io, Stripe app, "Storefront integration"; the mapping itself is the app's
 * `mapPaymentIntentStatusToTransactionResult`):
 *
 * - `paid`: `*_SUCCESS`, the payment is authorized or charged;
 * - `processing`: `*_REQUEST`, Stripe is still working on it;
 * - `notFinished`: `*_ACTION_REQUIRED`. The payment was read and it was not made: it still needs a payment
 *   method, a confirmation or the customer's authentication, or it was cancelled. The customer abandoned it or
 *   it failed, and the documented way on is a new payment;
 * - `unread`: `*_FAILURE`, an answer about another transaction, no answer. The app could not read the payment
 *   from Stripe. That is NOT a refused card: the app answers this way when its request to Stripe fails, and the
 *   payment may well have gone through. The documented way on is to ask again.
 *
 * A card the bank refuses never comes back through here as a refusal: Stripe.js reports it from
 * `confirmPayment`, and here it reads as `notFinished` (the payment needs a payment method again).
 */
export type GatewayReading = "paid" | "processing" | "notFinished" | "unread";

export function readGatewayEvent(type: string | null | undefined): GatewayReading {
	switch (type) {
		case "AUTHORIZATION_SUCCESS":
		case "CHARGE_SUCCESS":
			return "paid";
		case "AUTHORIZATION_REQUEST":
		case "CHARGE_REQUEST":
			return "processing";
		case "AUTHORIZATION_ACTION_REQUIRED":
		case "CHARGE_ACTION_REQUIRED":
			return "notFinished";
		default:
			return "unread";
	}
}

export type StripeOutcome =
	/** FULL coverage lets Saleor create the order. The order can still be pending. */
	| { kind: "authorized"; checkout: CheckoutFragment }
	/** The app read the payment as not made and the checkout holds nothing: the customer may pay again. */
	| { kind: "notPaid"; checkout: CheckoutFragment }
	/** Anything else. Nothing may be paid or ordered on this reading. */
	| { kind: "unknown" };

/**
 * How long to wait before asking again, after an answer that could not be read or a payment the app calls made
 * and the checkout does not show yet.
 */
const RETRY_DELAYS_MS = [1000, 2500] as const;

type ReconcileOptions = {
	/** Tests pass their own clock. */
	wait?: (ms: number) => Promise<void>;
	retryDelaysMs?: readonly number[];
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function askGateway(transactionId: string): Promise<GatewayReading> {
	try {
		const result = await getCheckoutTransport().processTransaction({ id: transactionId });
		if (!result.ok || result.data.transaction?.id !== transactionId) return "unread";
		return readGatewayEvent(result.data.transactionEvent?.type);
	} catch (error) {
		rethrowNextInternalError(error);
		return "unread";
	}
}

function isCoveredForOrder(checkout: CheckoutFragment): boolean {
	return isCheckoutReadyToComplete(checkout) && (getCheckoutPayAmount(checkout) ?? 0) > 0;
}

/**
 * Reconcile just the existing transaction: it asks about it, it never starts or confirms a payment.
 *
 * Two readings decide, and neither alone:
 * - `authorized` is only ever read from the checkout. What the app says can be lost or late, and the checkout
 *   can have been updated by the webhook meanwhile, so a checkout that shows the payment ends the wait at once;
 * - `notPaid` needs both: the app read the payment as not made AND the checkout holds no authorization and no
 *   charge. Either one missing leaves the result `unknown`.
 *
 * An answer that could not be read, and a payment the app calls made while the checkout does not show it yet,
 * are asked about again (twice, a few seconds in all) before the result is called unknown.
 */
export async function reconcileStripeAttempt(
	checkoutId: string,
	transactionId: string | null,
	refresh: () => Promise<CheckoutFragment | null>,
	options: ReconcileOptions = {},
): Promise<StripeOutcome> {
	const wait = options.wait ?? sleep;
	const retryDelays = options.retryDelaysMs ?? RETRY_DELAYS_MS;

	const readCheckout = async (): Promise<CheckoutFragment | null> => {
		try {
			const checkout = await refresh();
			return checkout?.id === checkoutId ? checkout : null;
		} catch (error) {
			rethrowNextInternalError(error);
			return null;
		}
	};

	for (let attempt = 0; ; attempt += 1) {
		const reading = transactionId ? await askGateway(transactionId) : "unread";
		const checkout = await readCheckout();
		// Both checkout statuses include pending amounts. FULL allows checkoutComplete even on a *_REQUEST.
		// Only the resulting order tells us whether funds are still pending, authorized or captured.
		if (checkout && isCoveredForOrder(checkout)) return { kind: "authorized", checkout };

		if (reading === "notFinished") {
			return checkout && checkout.authorizeStatus === "NONE" && checkout.chargeStatus === "NONE"
				? { kind: "notPaid", checkout }
				: { kind: "unknown" };
		}
		// Stripe is still working on it: nothing a few seconds would settle.
		if (reading === "processing") return { kind: "unknown" };
		// Without a transaction there is nobody to ask again.
		if (!transactionId || attempt >= retryDelays.length) return { kind: "unknown" };
		await wait(retryDelays[attempt]);
	}
}
