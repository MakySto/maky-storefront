/**
 * Do not queue an order behind a submission in another tab. The browser releases
 * the lock on settlement or navigation. This covers live documents on this origin
 * (including an in-page 3DS challenge), never replaces Saleor preflight, and
 * stores neither the checkout id nor payment details in shared storage.
 */
export async function withCheckoutTabLock(
	checkoutId: string,
	submit: () => Promise<void>,
	onBusy: () => void,
): Promise<void> {
	let entered = false;
	try {
		const locks = globalThis.navigator?.locks;
		if (locks) {
			await locks.request(`checkout-submit:${checkoutId}`, { ifAvailable: true }, (lock) => {
				entered = true;
				return lock ? submit() : onBusy();
			});
			return;
		}
	} catch (error) {
		// If submission itself failed, never execute a fallback attempt.
		if (entered) throw error;
	}
	// Older browsers and contexts without Web Locks retain the synchronous
	// same-page guard and server-side checks.
	await submit();
}
