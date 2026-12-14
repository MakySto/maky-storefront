import type { CheckoutLoadState } from "@/checkout/lib/checkout-types";

/**
 * Which screen the checkout shows before its steps.
 *
 * The server loader says why there is no checkout to show (`loadState`), and the three reasons are three
 * different statements to a customer:
 *  - Saleor did not answer: the cart is still there, so the customer is asked to try again;
 *  - the cart is empty, or there is no cart at all: said as an empty cart;
 *  - the checkout named in the address does not exist (it expired, or its order was placed): not found.
 * Until 2026-12-14 all three were answered "checkout not found", so an outage of a few seconds told a customer
 * with a full cart that the purchase was gone.
 */
export type CheckoutGate = "steps" | "skeleton" | "empty" | "unavailable" | "not-found";

export type CheckoutGateState = {
	loadState: CheckoutLoadState;
	/** A checkout is held in the page's state (the loader's, or a later refresh). */
	hasCheckout: boolean;
	/** Lines of that checkout. */
	lineCount: number;
	/** The customer's sign-in or a read is still in progress. */
	waiting: boolean;
};

export function checkoutGate({
	loadState,
	hasCheckout,
	lineCount,
	waiting,
}: CheckoutGateState): CheckoutGate {
	// A checkout in hand speaks for itself, whatever the first read said.
	if (hasCheckout) return lineCount > 0 ? "steps" : "empty";

	switch (loadState) {
		case "error":
			return "unavailable";
		case "empty":
		case "none":
			return "empty";
		default:
			// "not_found", and a checkout that was read and has since left the page's state.
			return waiting ? "skeleton" : "not-found";
	}
}
