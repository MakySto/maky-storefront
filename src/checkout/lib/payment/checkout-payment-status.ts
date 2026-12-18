import { type CheckoutAuthorizeStatusEnum, type CheckoutChargeStatusEnum } from "@/checkout/graphql";

/**
 * Saleor treats a checkout as payable when authorized + charged + pending amounts
 * cover checkout.totalPrice — capture is NOT required at checkout time.
 *
 * @see https://docs.saleor.io/developer/payments/lifecycle#authorization-status-calculation-for-checkout
 * @see https://docs.saleor.io/developer/payments/transactions#automatic-checkout-completion
 */
export function isCheckoutReadyToComplete(checkout: {
	authorizeStatus: CheckoutAuthorizeStatusEnum;
}): boolean {
	return checkout.authorizeStatus === "FULL";
}

/**
 * Both FULL statuses on a checkout may include pending amounts. Only the order
 * can distinguish confirmed authorization from settlement or pending funds.
 * A partial or contradictory result must not expose another full-price payment.
 */
export function getCheckoutPaymentCoverage(checkout: {
	authorizeStatus: CheckoutAuthorizeStatusEnum;
	chargeStatus: CheckoutChargeStatusEnum;
}): "none" | "covered" | "uncertain" {
	if (isCheckoutReadyToComplete(checkout)) return "covered";
	if (checkout.authorizeStatus === "NONE" && checkout.chargeStatus === "NONE") return "none";
	return "uncertain";
}

/** Whether checkoutComplete can be called (authorization coverage is enough). */
export function canCallCheckoutComplete(checkout: { authorizeStatus: CheckoutAuthorizeStatusEnum }): boolean {
	return isCheckoutReadyToComplete(checkout);
}
