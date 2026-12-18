import { getCheckoutTransport } from "@/checkout/lib/checkout-transport";
import {
	clearPaymentCompleting,
	markPaymentCompleting,
	stashPaymentCompletionError,
} from "@/checkout/lib/payment/checkout-payment-completion";
import { formatCheckoutCompleteError } from "@/checkout/lib/payment/format-checkout-complete-error";
import { navigateToOrderConfirmation } from "@/checkout/lib/navigate-to-order";
import { verifyOrderAttempt } from "./order-verification";

import type { PaymentTerms } from "./payment-quote";
import type { PaymentPreflightCode } from "@/checkout/lib/checkout-action-types";
import type { ServerCheckout } from "@/checkout/lib/checkout-types";

export type FinalizeCheckoutOrderResult =
	| { ok: true; orderId: string }
	| {
			ok: false;
			error: string;
			/**
			 * The request may have created the order (no answer, or an answer that says nothing either way). Only then
			 * does the customer have to verify before anything else: a refusal Saleor did give is shown with its
			 * reason, on the step it came from.
			 */
			unconfirmed?: true;
			code?: PaymentPreflightCode;
			checkout?: ServerCheckout | null;
	  };

let finalizeInFlight: Promise<FinalizeCheckoutOrderResult> | null = null;
let finalizeCheckoutId: string | null = null;

/** Converts a fully-authorized (or charged) checkout into an order and navigates to confirmation. */
export async function finalizeCheckoutOrder(
	checkoutId: string,
	_channelSlug: string,
	/** COD and free orders have no prior authorization to bind their terms. */
	quote?:
		| { kind: "cod"; expectedAmount: number; terms: PaymentTerms }
		| { kind: "free"; terms: PaymentTerms },
): Promise<FinalizeCheckoutOrderResult> {
	if (finalizeInFlight && finalizeCheckoutId === checkoutId) {
		return finalizeInFlight;
	}

	const run = (async (): Promise<FinalizeCheckoutOrderResult> => {
		markPaymentCompleting(checkoutId);

		const transport = getCheckoutTransport();
		const result = await verifyOrderAttempt(checkoutId, () =>
			quote?.kind === "cod"
				? transport.completeCodCheckout(checkoutId, quote.expectedAmount, quote.terms)
				: transport.completeCheckout(checkoutId, quote?.terms),
		);

		if (!result.ok) {
			const error = formatCheckoutCompleteError(result.error);
			if (!result.unconfirmed) stashPaymentCompletionError(error);
			clearPaymentCompleting();
			return {
				ok: false,
				error,
				...(result.unconfirmed ? { unconfirmed: true as const } : {}),
				code: result.code,
				checkout: result.checkout,
			};
		}

		// Client nav — see @/checkout/lib/navigate-to-order (server redirect would false-trigger payment errors).
		navigateToOrderConfirmation(result.orderId);

		return { ok: true, orderId: result.orderId };
	})();

	finalizeInFlight = run;
	finalizeCheckoutId = checkoutId;

	let placed = false;
	try {
		const outcome = await run;
		placed = outcome.ok;
		return outcome;
	} finally {
		if (!placed && finalizeInFlight === run) {
			finalizeInFlight = null;
			finalizeCheckoutId = null;
		}
	}
}
