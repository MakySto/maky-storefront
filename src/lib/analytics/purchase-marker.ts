/**
 * Which order this tab has just placed, so that its confirmation page measures the purchase exactly once.
 *
 * The confirmation page can be opened many times for one order: a reload, the tab reopened later, the
 * link in the order e-mail (on any device), the address `/checkout/complete?order=` that support sends.
 * Only the first view right after the order was created may put `purchase` into `dataLayer`, or one order
 * is counted as two sales in GA4 and Google Ads.
 *
 * Every order this shop creates reaches the confirmation page through `navigateToOrderConfirmation()`:
 * the card payment, the return from Stripe, cash on delivery, a zero total, the B2B checkout. That is
 * the one moment that knows an order is new, so it marks the order here just before it leaves. The
 * confirmation page takes the mark (and so removes it) when it measures. A reload finds no mark; a link
 * opened anywhere else never had one.
 *
 * `sessionStorage`, not `localStorage`: the confirmation opens in the same tab (`location.replace`),
 * and a mark that cannot outlive the tab cannot make a later visit count. Storage that refuses to work
 * (some private modes) costs the measurement of that one purchase, never a second count.
 */
export const ORDER_PLACED_KEY = "maky-order-placed";

type MarkStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The tab's session storage, or null where the browser refuses it. */
export function tabStorage(): MarkStorage | null {
	try {
		return typeof window === "undefined" ? null : window.sessionStorage;
	} catch {
		return null;
	}
}

/** Called right before the browser leaves for the confirmation of a newly created order. */
export function markOrderPlaced(orderId: string, storage: MarkStorage | null = tabStorage()): void {
	try {
		storage?.setItem(ORDER_PLACED_KEY, orderId);
	} catch {
		// Storage unavailable: this purchase goes unmeasured, the order is not affected.
	}
}

/** True once for the order this tab has just placed; the mark is gone afterwards. */
export function takeOrderPlaced(orderId: string | null, storage: MarkStorage | null = tabStorage()): boolean {
	if (!orderId || !storage) return false;
	try {
		if (storage.getItem(ORDER_PLACED_KEY) !== orderId) return false;
		storage.removeItem(ORDER_PLACED_KEY);
		return true;
	} catch {
		return false;
	}
}
