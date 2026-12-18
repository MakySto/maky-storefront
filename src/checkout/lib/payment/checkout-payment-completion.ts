import type { ReadonlyURLSearchParams } from "next/navigation";

/** sessionStorage value is the checkout id currently being completed. */
export const PAYMENT_COMPLETING_STORAGE_KEY = "checkout:payment-completing";

// Interruption copy (tiered by how far the money got — "try again" is only safe while
// nothing has been authorized at the PSP) lives in the next-intl catalog:
// `checkout.payment.interruptedBeforeCharge` / `interruptedAfterAuthorize` /
// `verificationUnavailable` via `useCheckoutPaymentMessages` (krok 2A). The former
// *_MESSAGE constants here were dead exports and were removed.

/** Survives PaymentStep unmount during the completing screen (shown on remount). */
export const PAYMENT_COMPLETION_ERROR_STORAGE_KEY = "checkout:payment-completion-error";

const completingListeners = new Set<() => void>();
const paymentActivityResetListeners = new Set<() => void>();
const paymentBusyListeners = new Set<() => void>();

/**
 * True from the press of the order button until that attempt ends. The payment step owns it; the
 * checkout around the step (header steps, logo, the summary's cart link) reads it, because a card is
 * confirmed, 3-D Secure included, BEFORE the completing screen replaces the step.
 */
let paymentBusy = false;

/** Bumped when the shopper aborts via browser Back — in-flight pay work must not re-lock the UI. */
let paymentFlowGeneration = 0;

/**
 * True while the completing flag was set by THIS page load (its async pipeline is alive).
 * Module state resets on reload — a sessionStorage flag without ownership means the
 * process/finalize pipeline died with the previous page and must be resumed.
 */
let completingOwnedByThisPageLoad = false;

function notifyPaymentCompletingListeners() {
	for (const listener of completingListeners) {
		listener();
	}
}

function notifyPaymentActivityResetListeners() {
	for (const listener of paymentActivityResetListeners) {
		listener();
	}
}

/** Subscribe to payment-completing flag changes (same-tab sessionStorage updates). */
export function subscribePaymentCompleting(listener: () => void): () => void {
	completingListeners.add(listener);
	return () => {
		completingListeners.delete(listener);
	};
}

/** The payment step reports its attempt here. Nothing else writes it. */
export function setCheckoutPaymentBusy(busy: boolean) {
	if (paymentBusy === busy) return;
	paymentBusy = busy;
	for (const listener of paymentBusyListeners) {
		listener();
	}
}

export function isCheckoutPaymentBusy(): boolean {
	return paymentBusy;
}

export function subscribeCheckoutPaymentBusy(listener: () => void): () => void {
	paymentBusyListeners.add(listener);
	return () => {
		paymentBusyListeners.delete(listener);
	};
}

/** Subscribe when payment UI should drop busy/overlay state (browser Back, flow abort). */
export function subscribePaymentActivityReset(listener: () => void): () => void {
	paymentActivityResetListeners.add(listener);
	return () => {
		paymentActivityResetListeners.delete(listener);
	};
}

/** Capture at the start of a pay attempt; compare before showing the completing screen. */
export function beginCheckoutPaymentFlow(): number {
	return paymentFlowGeneration;
}

export function isCheckoutPaymentFlowStale(flowGeneration: number): boolean {
	return flowGeneration !== paymentFlowGeneration;
}

/**
 * Exit processing UI after browser Back or an abandoned wallet flow.
 * Optionally stashes a payment-step error and invalidates in-flight pay promises.
 */
export function abortCheckoutPaymentFlow(message?: string) {
	paymentFlowGeneration += 1;
	if (message) {
		stashPaymentCompletionError(message);
	}
	clearPaymentCompleting();
	setCheckoutPaymentBusy(false);
	notifyPaymentActivityResetListeners();
}

export function markPaymentCompleting(checkoutId: string) {
	try {
		sessionStorage.setItem(PAYMENT_COMPLETING_STORAGE_KEY, checkoutId);
	} catch {
		// ignore
	}

	completingOwnedByThisPageLoad = true;
	notifyPaymentCompletingListeners();
}

export function clearPaymentCompleting() {
	try {
		sessionStorage.removeItem(PAYMENT_COMPLETING_STORAGE_KEY);
	} catch {
		// ignore
	}

	completingOwnedByThisPageLoad = false;
	notifyPaymentCompletingListeners();
}

/**
 * Completing flag that survived a reload: the previous page's process/finalize
 * pipeline is dead and nobody will clear the flag — the resume flow must take over.
 */
export function isPaymentCompletingOrphaned(checkoutId: string | null): boolean {
	if (completingOwnedByThisPageLoad) {
		return false;
	}

	return isPaymentCompleting(checkoutId);
}

// This hand-off only crosses the verification screen's unmount. Do not replay a
// previous checkout's notice as a payment failure on a later visit.
let verificationNotice: { id: string; message: string } | null = null;
export function stashVerificationNotice(id: string, message: string) {
	verificationNotice = { id, message };
}
export function consumeVerificationNotice(id: string) {
	const notice = verificationNotice;
	verificationNotice = null;
	return notice?.id === id ? notice.message : null;
}

/** Persist a payment error across the completing-screen transition. */
export function stashPaymentCompletionError(message: string) {
	if (!message) {
		return;
	}

	try {
		sessionStorage.setItem(PAYMENT_COMPLETION_ERROR_STORAGE_KEY, message);
	} catch {
		// ignore
	}
}

/** Read and clear a stashed post-confirm payment error (once per return to payment step). */
export function consumePaymentCompletionError(): string | null {
	try {
		const message = sessionStorage.getItem(PAYMENT_COMPLETION_ERROR_STORAGE_KEY);
		if (message) {
			sessionStorage.removeItem(PAYMENT_COMPLETION_ERROR_STORAGE_KEY);
			return message;
		}
	} catch {
		// ignore
	}

	return null;
}

/** True only when the stored checkout id matches the active checkout session. */
export function isPaymentCompleting(forCheckoutId?: string | null): boolean {
	try {
		const stored = sessionStorage.getItem(PAYMENT_COMPLETING_STORAGE_KEY);
		if (!stored) {
			return false;
		}

		if (!forCheckoutId || stored !== forCheckoutId) {
			clearPaymentCompleting();
			return false;
		}

		return true;
	} catch {
		return false;
	}
}

type SearchParamsLike = URLSearchParams | ReadonlyURLSearchParams;

function hasProcessingPaymentParam(params: SearchParamsLike): boolean {
	return params.get("processingPayment") === "true";
}

function readCheckoutIdFromParams(params: SearchParamsLike): string | null {
	const checkoutId = params.get("checkout");
	return checkoutId || null;
}

/** True while payment authorize/complete is running for this checkout. */
export function isCheckoutPaymentActive(
	searchParams?: SearchParamsLike | null,
	checkoutId?: string | null,
): boolean {
	if (searchParams && hasProcessingPaymentParam(searchParams)) {
		return true;
	}

	const resolvedCheckoutId = checkoutId ?? (searchParams ? readCheckoutIdFromParams(searchParams) : null);

	return isPaymentCompleting(resolvedCheckoutId);
}
