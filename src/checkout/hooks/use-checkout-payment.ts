"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type AddressFragment, type CheckoutFragment } from "@/checkout/graphql";
import { type BillingAddressData } from "@/checkout/components/payment";
import {
	canSubmitPayment,
	executePayment,
	resolvePaymentProvider,
	updateCheckoutBilling,
	type ResolvedPaymentProvider,
} from "@/checkout/lib/payment";
import {
	buildCheckoutPriceChangeNotice,
	getCheckoutPayAmount,
	getCheckoutPayCurrency,
	hasMaterialCheckoutTotalChange,
	type CheckoutPriceChangeNotice,
} from "@/checkout/lib/payment/checkout-pay-amount";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import {
	clearPaymentCompleting,
	markPaymentCompleting,
	stashPaymentCompletionError,
} from "@/checkout/lib/payment/checkout-payment-completion";
import { focusFirstInvalidField } from "@/checkout/lib/focus-invalid";
import { navigateToOrderConfirmation } from "@/checkout/lib/navigate-to-order";
import { billingErrorFieldIds } from "@/checkout/lib/payment/billing-field-ids";
import { rethrowNextInternalError } from "@/checkout/lib/rethrow-next-internal-error";
import { samePaymentTerms, paymentTerms } from "@/checkout/lib/payment/payment-quote";
import { orderSubmitGate } from "@/checkout/lib/payment/order-submit-gate";
import { useCheckoutGatewayMessages } from "@/checkout/hooks/use-checkout-gateway-messages";
import { useCheckoutPaymentMessages } from "@/checkout/hooks/use-checkout-payment-messages";

type UseCheckoutPaymentParams = {
	checkout: CheckoutFragment;
	submissionBlocked?: boolean;
	billingData: BillingAddressData;
	sameAsBilling: boolean;
	hasShippingAddress: boolean;
	shippingAddress: AddressFragment | null | undefined;
	userAddresses: ReadonlyArray<AddressFragment> | undefined;
	authenticated: boolean;
	/** Company purchase: keep the billing address saved in the Information step (see `updateCheckoutBilling`). */
	preserveBilling?: boolean;
};

// Adopted from upstream use-checkout-payment; MAKY adaptation: navigateToOrderConfirmation
// comes from @/checkout/lib/navigate-to-order (B.4.3 file, no lib/payment/navigate-to-order).
export function useCheckoutPayment({
	checkout,
	submissionBlocked = false,
	billingData,
	sameAsBilling,
	hasShippingAddress,
	shippingAddress,
	userAddresses,
	authenticated,
	preserveBilling,
}: UseCheckoutPaymentParams) {
	const { refreshCheckout } = useCheckoutData();
	const paymentMessages = useCheckoutPaymentMessages();
	const gatewayMessages = useCheckoutGatewayMessages();

	const [isProcessing, setIsProcessing] = useState(false);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [priceChangeNotice, setPriceChangeNotice] = useState<CheckoutPriceChangeNotice | null>(null);

	const setPaymentError = useCallback((message: string) => {
		// Each new client submission starts with onError(""). A previous billing error
		// must not survive it and mask the result of the latest attempt.
		setErrors(message ? { payment: message } : {});
	}, []);

	// Wait for the fieldset to be enabled again. Trying to focus it in the server callback fails
	// while the form is still locked. A saved address has no editable fields, so show the alert instead.
	const pendingBillingFocus = useRef(false);
	const setBillingErrors = useCallback((fieldErrors: Record<string, string>, focusField?: string) => {
		const editable =
			focusField && billingErrorFieldIds(fieldErrors).some((id) => document.getElementById(id));
		pendingBillingFocus.current = Boolean(editable);
		setErrors(focusField && !editable ? { ...fieldErrors, billing: fieldErrors[focusField] } : fieldErrors);
	}, []);

	useEffect(() => {
		if (!pendingBillingFocus.current || submissionBlocked || isProcessing) return;
		pendingBillingFocus.current = false;
		focusFirstInvalidField(billingErrorFieldIds(errors));
	}, [errors, isProcessing, submissionBlocked]);

	const setPriceChangeNoticeState = useCallback((notice: CheckoutPriceChangeNotice | null) => {
		setPriceChangeNotice(notice);
	}, []);

	const provider: ResolvedPaymentProvider = resolvePaymentProvider(checkout.availablePaymentGateways);

	const submit = useCallback(
		async (event?: React.FormEvent) => {
			if (event) {
				event.preventDefault();
			}

			// A second click inside the task of the first reaches this handler before the button is drawn disabled.
			if (submissionBlocked || isProcessing || !orderSubmitGate.enter()) return;

			setErrors({});
			setIsProcessing(true);
			let orderPlaced = false;
			let phase: "billing" | "quote" | "payment" = "billing";

			const displayedAmount = getCheckoutPayAmount(checkout);

			try {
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
					setBillingErrors(billingResult.errors, billingResult.focusField);
					return;
				}

				phase = "quote";
				const liveCheckout = await refreshCheckout();
				if (!liveCheckout) {
					setErrors({
						payment: paymentMessages.totalsRefreshFailed,
					});
					return;
				}

				const payAmount = getCheckoutPayAmount(liveCheckout);
				if (payAmount === null) {
					setErrors({
						payment: paymentMessages.totalUnavailable,
					});
					return;
				}

				const currency = getCheckoutPayCurrency(liveCheckout);
				if (!currency) {
					setErrors({
						payment: paymentMessages.currencyUnavailable,
					});
					return;
				}

				const liveProvider = resolvePaymentProvider(liveCheckout.availablePaymentGateways);
				if (
					!samePaymentTerms(checkout, liveCheckout) ||
					displayedAmount === null ||
					(payAmount > 0 &&
						(provider.type !== "dummy" ||
							liveProvider.type !== "dummy" ||
							liveProvider.gateway.id !== provider.gateway.id))
				) {
					setErrors({ payment: paymentMessages.orderUpdated });
					return;
				}

				if (hasMaterialCheckoutTotalChange(displayedAmount, payAmount, 0.005)) {
					setPriceChangeNotice(buildCheckoutPriceChangeNotice(displayedAmount, payAmount, currency));
					return;
				}

				setPriceChangeNotice(null);
				phase = "payment";
				markPaymentCompleting(liveCheckout.id);

				const payResult = await executePayment(
					provider,
					{
						checkoutId: liveCheckout.id,
						amount: payAmount,
						terms: paymentTerms(checkout),
					},
					gatewayMessages,
				);

				if (!payResult.ok) {
					const nextErrors: Record<string, string> = {};
					if (payResult.errorKey) {
						nextErrors[payResult.errorKey] = payResult.error;
					}
					if (payResult.fieldErrors) {
						Object.assign(nextErrors, payResult.fieldErrors);
					}
					if (!payResult.errorKey && !payResult.fieldErrors) {
						nextErrors.payment = payResult.error;
					}
					const paymentMessage = nextErrors.payment;
					if (paymentMessage) {
						stashPaymentCompletionError(paymentMessage);
					}
					setErrors(nextErrors);
					return;
				}

				orderPlaced = true;
				navigateToOrderConfirmation(payResult.orderId);
			} catch (error) {
				rethrowNextInternalError(error);
				if (phase === "billing") {
					setBillingErrors({ billing: paymentMessages.billingSaveFailed });
				} else if (phase === "quote") {
					setPaymentError(paymentMessages.totalsRefreshFailed);
				} else {
					stashPaymentCompletionError(paymentMessages.unexpectedError);
					setPaymentError(paymentMessages.unexpectedError);
				}
			} finally {
				orderSubmitGate.leave();
				setIsProcessing(false);
				if (!orderPlaced) {
					clearPaymentCompleting();
				}
			}
		},
		[
			checkout,
			submissionBlocked,
			isProcessing,
			setBillingErrors,
			setPaymentError,
			sameAsBilling,
			hasShippingAddress,
			billingData,
			shippingAddress,
			userAddresses,
			authenticated,
			preserveBilling,
			provider,
			refreshCheckout,
			paymentMessages,
			gatewayMessages,
		],
	);

	return {
		submit,
		errors,
		setPaymentError,
		setBillingErrors,
		setPriceChangeNotice: setPriceChangeNoticeState,
		priceChangeNotice,
		provider,
		canSubmit: canSubmitPayment(provider),
		isProcessing,
		isPaymentProcessing: isProcessing,
		isCompletingOrder: isProcessing,
		isLoading: isProcessing,
	};
}
