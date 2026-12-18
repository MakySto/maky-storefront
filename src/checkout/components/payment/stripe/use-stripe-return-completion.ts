"use client";

import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { withCheckoutTabLock } from "@/checkout/lib/payment/checkout-tab-lock";
import { getCheckoutTransport } from "@/checkout/lib/checkout-transport";
import {
	clearPaymentCompleting,
	isPaymentCompletingOrphaned,
	markPaymentCompleting,
} from "@/checkout/lib/payment/checkout-payment-completion";
import { useCheckoutPaymentMessages } from "@/checkout/hooks/use-checkout-payment-messages";
import { finalizeCheckoutOrder } from "@/checkout/lib/payment/finalize-checkout-order";
import { requireOrderVerification } from "@/checkout/lib/payment/order-verification";
import { rethrowNextInternalError } from "@/checkout/lib/rethrow-next-internal-error";
import {
	clearStripeTransactionId,
	getOrphanedStripeTransactionId,
	getStoredStripeTransactionId,
	storeStripeTransactionId,
} from "@/checkout/lib/payment/stripe-transaction-storage";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import { getQueryParams } from "@/checkout/lib/utils/url";
import { clearStripeReturnUrlParams } from "./clear-stripe-return-url";
import { reconcileStripeAttempt } from "./reconcile-stripe-attempt";
import { reportStripeReturnFailure } from "./report-stripe-return-failure";

type UseStripeReturnCompletionParams = {
	checkoutId: string;
	channelSlug?: string;
	onError: (message: string) => void;
};

/**
 * A 3DS return and a page reload during in-modal verification both resume the existing transaction.
 * Only a confirmed authorization can finish the checkout. Never start a new transaction on return.
 */
export function useStripeReturnCompletion({
	checkoutId,
	channelSlug,
	onError,
}: UseStripeReturnCompletionParams) {
	const searchParams = useSearchParams();
	const paymentMessages = useCheckoutPaymentMessages();
	const { setCheckout } = useCheckoutData();
	const attempted = useRef(false);

	useEffect(() => {
		const { paymentIntent, paymentIntentClientSecret, processingPayment, transaction } =
			getQueryParams(searchParams);
		const returning = processingPayment === "true";
		const stored = returning
			? getStoredStripeTransactionId(checkoutId)
			: getOrphanedStripeTransactionId(checkoutId);
		if (!returning && !stored && !isPaymentCompletingOrphaned(checkoutId)) return;
		// Once per mount, including Strict Mode and the interval before Next observes a cleared URL.
		if (attempted.current) return;
		attempted.current = true;

		const verify = () => {
			requireOrderVerification(checkoutId);
			if (returning) clearStripeReturnUrlParams();
			clearPaymentCompleting();
		};

		if (returning) {
			if (!paymentIntent || !paymentIntentClientSecret || (transaction && stored && transaction !== stored)) {
				verify();
				return;
			}
			// A browser redirect_status is only a hint. A new payment is offered only when the payment app
			// read this one as not made and the checkout holds nothing (`reconcileStripeAttempt`).
		}

		const transactionId = stored ?? (returning ? transaction : null) ?? null;
		// A return that landed in another tab or browser (a bank app that opens the default browser) has the
		// transaction only in its address. Keep it, so that the verification screen can ask about it as well.
		if (transactionId && !stored) storeStripeTransactionId(transactionId, checkoutId);
		markPaymentCompleting(checkoutId);
		const resume = async () => {
			try {
				const result = await reconcileStripeAttempt(checkoutId, transactionId, async () => {
					const read = await getCheckoutTransport().fetchCheckout(checkoutId);
					return read.ok ? read.checkout : null;
				});
				if (result.kind === "notPaid") {
					// The payment app read the payment and it was not made (abandoned at the bank, failed or cancelled),
					// and the checkout holds nothing. The step opens again with the unpaid checkout and says so.
					setCheckout(result.checkout);
					reportStripeReturnFailure(paymentMessages.interruptedBeforeCharge, onError);
					return;
				}
				if (result.kind !== "authorized" || (channelSlug && channelSlug !== result.checkout.channel.slug)) {
					verify();
					return;
				}

				clearStripeTransactionId();
				const complete = await finalizeCheckoutOrder(checkoutId, result.checkout.channel.slug);
				if (complete.ok) return; // Successful navigation owns the processing lock until the page unloads.
				if (complete.unconfirmed) {
					verify();
					return;
				}
				// Saleor refused the order and said why. The payment stays on the checkout: the step shows the paid
				// checkout with "finish the order" and the reason (`finalizeCheckoutOrder` stashed it for the step).
				setCheckout(result.checkout);
				if (returning) clearStripeReturnUrlParams();
				onError(complete.error);
			} catch (error) {
				rethrowNextInternalError(error);
				verify();
			}
		};

		void withCheckoutTabLock(checkoutId, resume, verify);
	}, [channelSlug, checkoutId, onError, paymentMessages, searchParams, setCheckout]);
}
