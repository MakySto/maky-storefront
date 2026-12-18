"use client";

import { useSyncExternalStore } from "react";
import {
	isCheckoutPaymentBusy,
	subscribeCheckoutPaymentBusy,
} from "@/checkout/lib/payment/checkout-payment-completion";

const notBusy = () => false;

/** Whether a payment attempt is running, for the parts of the checkout outside the payment step. */
export function useCheckoutPaymentBusy(): boolean {
	return useSyncExternalStore(subscribeCheckoutPaymentBusy, isCheckoutPaymentBusy, notBusy);
}
