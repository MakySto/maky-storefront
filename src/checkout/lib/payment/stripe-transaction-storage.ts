export const STRIPE_TRANSACTION_STORAGE_KEY = "stripeTransactionId";
const CHECKOUT_KEY = "stripeTransactionCheckout";

/**
 * Distinguishes "stored by the current page load" from "survived a reload".
 * An id that survived a reload is evidence of an interrupted payment attempt
 * (in-modal 3DS confirm + refresh) that must be reconciled before showing a pay form.
 */
let storedByThisPageLoad = false;

export function storeStripeTransactionId(transactionId: string, checkoutId?: string) {
	try {
		if (checkoutId) sessionStorage.setItem(CHECKOUT_KEY, checkoutId);
		else sessionStorage.removeItem(CHECKOUT_KEY);
		sessionStorage.setItem(STRIPE_TRANSACTION_STORAGE_KEY, transactionId);
		storedByThisPageLoad = true;
	} catch {
		// ignore
	}
}

export function clearStripeTransactionId() {
	try {
		sessionStorage.removeItem(STRIPE_TRANSACTION_STORAGE_KEY);
		sessionStorage.removeItem(CHECKOUT_KEY);
	} catch {
		// ignore
	}
	storedByThisPageLoad = false;
}

export function getStoredStripeTransactionId(checkoutId?: string): string | null {
	try {
		const owner = sessionStorage.getItem(CHECKOUT_KEY);
		if (checkoutId && owner && owner !== checkoutId) return null;
		return sessionStorage.getItem(STRIPE_TRANSACTION_STORAGE_KEY);
	} catch {
		return null;
	}
}

/** Transaction id left behind by a previous page load — an interrupted attempt to reconcile. */
export function getOrphanedStripeTransactionId(checkoutId?: string): string | null {
	if (storedByThisPageLoad) {
		return null;
	}

	return getStoredStripeTransactionId(checkoutId);
}
