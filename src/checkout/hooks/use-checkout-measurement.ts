"use client";

import { useCallback, useEffect } from "react";

import {
	beginCheckoutKey,
	checkoutPayload,
	chosenDelivery,
	paymentInfoKey,
	shippingInfoKey,
	type CheckoutLike,
} from "@/lib/analytics/checkout-events";
import { firstTimeInTab, pushEcommerceEvent } from "@/lib/analytics/ecommerce";

/**
 * `begin_checkout` and `add_shipping_info` for the checkout on show (`lib/analytics/checkout-events.ts`). The checkout
 * view calls it once; it renders nothing and changes nothing in the checkout.
 */
export function useCheckoutMeasurement(checkout: CheckoutLike | null | undefined, step: string): void {
	const checkoutId = checkout?.id;
	const hasLines = Boolean(checkout?.lines.length);
	const delivery = checkout && step === "PAYMENT" ? chosenDelivery(checkout) : null;

	useEffect(() => {
		if (!checkout || !hasLines || !firstTimeInTab(beginCheckoutKey(checkout))) return;
		pushEcommerceEvent("begin_checkout", checkoutPayload(checkout));
		// Once per checkout; the lines it opened with.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [checkoutId, hasLines]);

	useEffect(() => {
		if (!checkout || !delivery || !firstTimeInTab(shippingInfoKey(checkout, delivery.id))) return;
		pushEcommerceEvent("add_shipping_info", checkoutPayload(checkout, { shipping_tier: delivery.name }));
		// Once per checkout and delivery, when the payment step shows it.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [checkoutId, delivery?.id]);
}

/**
 * A function that sends `add_payment_info` for a submitted payment, once per checkout and kind of payment. The
 * payment step calls it where every payment form reports that a payment has started.
 */
export function usePaymentInfoMeasurement(
	checkout: CheckoutLike | null | undefined,
): (paymentType: "cash_on_delivery" | "online") => void {
	return useCallback(
		(paymentType) => {
			if (!checkout || !firstTimeInTab(paymentInfoKey(checkout, paymentType))) return;
			pushEcommerceEvent("add_payment_info", checkoutPayload(checkout, { payment_type: paymentType }));
		},
		[checkout],
	);
}
