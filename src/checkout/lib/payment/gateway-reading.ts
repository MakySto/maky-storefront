import { type TransactionProcessPayload } from "@/checkout/lib/checkout-action-types";

/**
 * What the payment app says about one transaction, as the Saleor Stripe app documents its answers to
 * `transactionProcess` (docs.saleor.io, Stripe app, "Storefront integration"; the mapping itself is the app's
 * `mapPaymentIntentStatusToTransactionResult`):
 *
 * - `paid`: `*_SUCCESS`, the payment is authorized or charged;
 * - `processing`: `*_REQUEST`, Stripe is still working on it;
 * - `notFinished`: the payment was read and it was not made. Either `*_ACTION_REQUIRED` (it still needs a payment
 *   method, a confirmation or the customer's authentication, or it was cancelled), or a `*_FAILURE` that carries
 *   the app's own words for a payment Stripe reported as failed. The documented way on is a new payment;
 * - `unread`: every other `*_FAILURE`, an answer about another transaction, no answer. The app could not read the
 *   payment from Stripe. That is NOT a refused card: the payment may well have gone through.
 *
 * Why the words matter: Saleor answers `transactionProcess` with the first final event it holds and then does not
 * ask the app any more (`get_already_processed_event`). When Stripe's `payment_intent.payment_failed` arrives before
 * the customer is back from the bank, that event is a `*_FAILURE`, the same type the app used to record for a
 * failed read (before 2.15.1). Read by its type alone, a payment the bank refused could never be told from an
 * unknown one, and the customer stayed on the verification screen for good.
 */
export type GatewayReading = "paid" | "processing" | "notFinished" | "unread";

/** `ChargeFailureResult` and `AuthorizationFailureResult` of the app, the same in 2.6.9 and 2.16.9. */
const PAYMENT_FAILED_MESSAGE = "Payment intent failed";

export function readGatewayEvent(type: string | null | undefined, message?: string | null): GatewayReading {
	switch (type) {
		case "AUTHORIZATION_SUCCESS":
		case "CHARGE_SUCCESS":
			return "paid";
		case "AUTHORIZATION_REQUEST":
		case "CHARGE_REQUEST":
			return "processing";
		case "AUTHORIZATION_ACTION_REQUIRED":
		case "CHARGE_ACTION_REQUIRED":
			return "notFinished";
		case "AUTHORIZATION_FAILURE":
		case "CHARGE_FAILURE":
			// Any other wording, a changed one included, stays unread: the customer verifies, and pays nothing twice.
			return message?.trim() === PAYMENT_FAILED_MESSAGE ? "notFinished" : "unread";
		default:
			return "unread";
	}
}

/**
 * The event alone goes stale. Saleor answers with the first final event for good, so a payment refunded later would
 * stay `paid` and one that failed after a while would stay `processing`, and the customer could never pay again.
 * The amounts of the transaction are current: when it holds nothing and nothing is on its way in or back, a payment
 * that was made has been returned (by the shop, or by Saleor releasing an abandoned checkout), and one that Stripe
 * was still working on has failed.
 */
export function readGatewayAnswer({
	transaction,
	transactionEvent,
}: TransactionProcessPayload): GatewayReading {
	const reading = readGatewayEvent(transactionEvent?.type, transactionEvent?.message);
	if (!transaction?.chargedAmount) return reading;

	const sum = (...amounts: Array<{ amount: number } | undefined>) =>
		amounts.reduce((total, money) => total + (money?.amount ?? 0), 0);
	const held = sum(
		transaction.authorizedAmount,
		transaction.authorizePendingAmount,
		transaction.chargedAmount,
		transaction.chargePendingAmount,
		transaction.refundPendingAmount,
		transaction.cancelPendingAmount,
	);
	const returned = sum(transaction.refundedAmount, transaction.canceledAmount);
	return held === 0 && (returned > 0 || reading === "processing") ? "notFinished" : reading;
}
