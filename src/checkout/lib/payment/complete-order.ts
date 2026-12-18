import { getCheckoutTransport } from "@/checkout/lib/checkout-transport";
import { type PaymentResult } from "./types";
import { verifyOrderAttempt } from "./order-verification";

/** Shared final step: convert checkout to order after payment is authorized. */
export async function completeCheckoutOrder(
	checkoutId: string,
	freeOrder?: import("./payment-quote").PaymentTerms,
): Promise<PaymentResult> {
	const result = await verifyOrderAttempt(checkoutId, () =>
		getCheckoutTransport().completeCheckout(checkoutId, freeOrder),
	);

	if (!result.ok) {
		return {
			ok: false,
			error: result.error,
			errorKey: "payment",
		};
	}

	return { ok: true, orderId: result.orderId };
}
