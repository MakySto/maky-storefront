"use client";

import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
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
} from "@/checkout/lib/payment/stripe-transaction-storage";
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
			// A browser redirect_status is only a hint. Only a verified transaction
			// refusal and a matching unpaid checkout may expose a new payment.
		}

		const transactionId = stored ?? (returning ? transaction : null);
		markPaymentCompleting(checkoutId);
		const resume = async () => {
			try {
				const result = await reconcileStripeAttempt(checkoutId, transactionId ?? null, async () => {
					const read = await getCheckoutTransport().fetchCheckout(checkoutId);
					return read.ok ? read.checkout : null;
				});
				if (result.kind === "declined") {
					reportStripeReturnFailure(paymentMessages.bankDeclined, onError);
					return;
				}
				if (result.kind !== "authorized" || (channelSlug && channelSlug !== result.checkout.channel.slug)) {
					verify();
					return;
				}

				clearStripeTransactionId();
				const complete = await finalizeCheckoutOrder(checkoutId, result.checkout.channel.slug);
				if (!complete.ok) verify();
				// Successful navigation owns the processing lock until the page unloads.
			} catch (error) {
				rethrowNextInternalError(error);
				verify();
			}
		};

		void resume();
	}, [channelSlug, checkoutId, onError, paymentMessages, searchParams]);
}
