import type {
	CheckoutCompleteActionResult,
	PlacedOrderLookupResult,
} from "@/checkout/lib/checkout-action-types";
import type { ServerCheckout } from "@/checkout/lib/checkout-types";
import { getCheckoutPaymentLibMessages } from "./gateway-messages";
import { rethrowNextInternalError } from "@/checkout/lib/rethrow-next-internal-error";
import { codOffer, hasCodDeliverySelected } from "@/checkout/lib/cod";
import { isCheckoutFreeOrder } from "./checkout-pay-amount";

// A reload can interrupt checkoutComplete *after* Saleor created the order. Treat its
// outcome as unknown until an explicit, read-only check. Never store customer data.
const key = (id: string) => "checkout:verify-order:" + id;
const pending = new Set<string>();
const sending = new Set<string>();
const listeners = new Set<() => void>();

export function subscribeOrderVerification(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function notify() {
	for (const listener of listeners) listener();
}

export function needsOrderVerification(id: string | null) {
	if (!id || sending.has(id)) return false;
	if (pending.has(id)) return true;
	try {
		return sessionStorage.getItem(key(id)) === "1";
	} catch {
		return false;
	}
}

export function clearOrderVerification(id: string) {
	pending.delete(id);
	try {
		sessionStorage.removeItem(key(id));
	} catch {
		// In-memory guard remains available with storage disabled.
	}
	notify();
}

/**
 * The page is being left for good: the order was found, or the checkout no longer exists. The next page load
 * must not ask again, while this one keeps the verification screen until it unloads, so that the checkout
 * behind it never shows for a moment on the way out.
 */
export function endOrderVerificationOnLeave(id: string) {
	try {
		sessionStorage.removeItem(key(id));
	} catch {
		// The in-memory guard ends with the page.
	}
}

export function requireOrderVerification(id: string) {
	pending.add(id);
	try {
		sessionStorage.setItem(key(id), "1");
	} catch {
		// Reload protection is best effort when storage is disabled.
	}
	notify();
}

export async function verifyOrderAttempt(
	id: string,
	send: () => Promise<CheckoutCompleteActionResult>,
): Promise<CheckoutCompleteActionResult> {
	const unknown = {
		ok: false,
		unconfirmed: true,
		error: getCheckoutPaymentLibMessages().orderUnconfirmed,
	} as const;
	if (sending.has(id) || needsOrderVerification(id)) return unknown;
	sending.add(id);
	requireOrderVerification(id);
	try {
		const result = await send();
		if (result.ok || !result.unconfirmed) clearOrderVerification(id);
		return result;
	} catch (error) {
		rethrowNextInternalError(error);
		return unknown;
	} finally {
		sending.delete(id);
		notify();
	}
}

/**
 * A reload can overtake a slow order submission. Re-read before reopening COD or
 * a free checkout. Even two open snapshots are not proof of failure, so this
 * never resubmits and the caller must describe only what was observed.
 */
export async function checkOrderAfterInterruption(
	id: string,
	find: (id: string) => Promise<PlacedOrderLookupResult>,
): Promise<PlacedOrderLookupResult> {
	const first = await find(id);
	if (first.status !== "open" || verifiedCheckoutAction(id, first.checkout) !== "review") return first;
	await new Promise((resolve) => setTimeout(resolve, 2500));
	return find(id);
}

/** An absent checkout does not prove success or failure. Never interpret partial coverage as unpaid. */
export function verifiedCheckoutAction(id: string, checkout: ServerCheckout | null, hasCardAttempt = false) {
	if (!checkout || checkout.id !== id || !checkout.lines?.length || !checkout.totalPrice?.gross)
		return "unknown";
	// Another tab can change delivery or apply a voucher while a card attempt is unresolved.
	// Neither a new COD selection nor a zero balance settles that earlier transaction.
	if (hasCardAttempt && (isCheckoutFreeOrder(checkout) || hasCodDeliverySelected(checkout))) return "unknown";
	if (checkout.authorizeStatus === "FULL") {
		if (checkout.totalPrice.gross.amount > 0 && !hasCodDeliverySelected(checkout)) return "authorized";
		// Saleor may mark a fully discounted checkout FULL without any card transaction.
		if (isCheckoutFreeOrder(checkout) && checkout.chargeStatus === "NONE") return "review";
		return "unknown";
	}
	if (checkout.authorizeStatus !== "NONE" || checkout.chargeStatus !== "NONE") return "unknown";
	// A card may still be settling. A zero balance due to a voucher and COD need no transaction.
	return codOffer(checkout)?.selected || isCheckoutFreeOrder(checkout) ? "review" : "unknown";
}
