import { clearPaymentCompleting } from "@/checkout/lib/payment/checkout-payment-completion";

import { clearStripeTransactionId } from "@/checkout/lib/payment/stripe-transaction-storage";

import { clearStripeReturnUrlParams } from "./clear-stripe-return-url";

/** Exit the processing screen and hand the message to the payment step for inline display. */
export function reportStripeReturnFailure(message: string, onError: (message: string) => void): void {
	clearStripeReturnUrlParams();
	// The shell owns the return message. A second copy in session storage would replay on the next visit.
	clearPaymentCompleting();
	clearStripeTransactionId();
	onError(message);
}
