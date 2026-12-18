import { type CheckoutFragment } from "@/checkout/graphql";
import { isCheckoutFreeOrder } from "@/checkout/lib/payment/checkout-pay-amount";
import { getCheckoutPaymentCoverage } from "@/checkout/lib/payment/checkout-payment-status";

type CheckoutPaymentUiState = Pick<
	CheckoutFragment,
	"authorizeStatus" | "chargeStatus" | "totalPrice" | "subtotalPrice" | "discount"
>;

/**
 * Only a fully unpaid checkout can offer a new full-price payment.
 * $0 totals also reach FULL without a transaction but still need FreeOrderCheckout.
 */
export function shouldShowPaymentMethodArea(checkout: CheckoutPaymentUiState): boolean {
	if (isCheckoutFreeOrder(checkout)) {
		return true;
	}

	return getCheckoutPaymentCoverage(checkout) === "none";
}
