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

/** A recorded payment may still be processing. No notice permits another full payment. */
export function paymentCoverageNotice(checkout: CheckoutPaymentUiState, codSelected: boolean) {
	if (shouldShowPaymentMethodArea(checkout)) return null;
	if (checkout.authorizeStatus === "FULL") return codSelected ? "coveredCod" : null;
	if (
		checkout.authorizeStatus === "PARTIAL" &&
		(checkout.chargeStatus === "NONE" || checkout.chargeStatus === "PARTIAL")
	)
		return "partialCoverage";
	return "verificationUnavailable";
}
