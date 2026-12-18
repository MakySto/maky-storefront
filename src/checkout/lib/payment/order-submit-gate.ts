import { withCheckoutTabLock } from "./checkout-tab-lock";

/**
 * One order submission at a time, decided synchronously.
 *
 * A button disabled through React state is disabled from the next render on. Two taps of a hand are far enough
 * apart for that render (in a browser, 2026-12-18: one attempt). Two clicks inside one task are not (a script, an
 * assistive tool, a driver that fires twice): both reached the handler, the billing address was written twice,
 * and the shared submit started the payment twice. `checkoutComplete` was sent once even then, because
 * `finalizeCheckoutOrder` is single flight, as the card flow is (`payInFlight`); cash on delivery, an order with
 * nothing to pay and the shared submit had only the state in front of it. Here the second call is refused before
 * anything is sent.
 *
 * The gate opens again when the call that took it has ended, whatever its outcome: a refused payment can be
 * tried again, and an order placed in this tab does not close the gate for the next one.
 */
export function createOrderSubmitGate() {
	let running = false;
	let revision = 0;
	const gate = {
		/** A wallet sheet opened before a method change must not confirm after the gate reopens. */
		get revision(): number {
			return revision;
		},
		/** Whether a submission or a method change is on its way. */
		get running(): boolean {
			return running;
		},
		/** Takes the gate; `false` when a submission is already on its way. */
		enter(): boolean {
			if (running) return false;
			running = true;
			revision++;
			return true;
		},
		leave(): void {
			running = false;
		},
		/** Runs `submit` unless one is already on its way; answers `false` for the call it refused. */
		async run(submit: () => Promise<void>): Promise<boolean> {
			if (!gate.enter()) return false;
			try {
				await submit();
			} finally {
				gate.leave();
			}
			return true;
		},
	};
	return gate;
}

/** Shared by every way of placing an order on the payment step: only one can be on its way. */
export const orderSubmitGate = createOrderSubmitGate();

/** Take the synchronous gate first, before waiting for a cross-tab lock. */
export function runCheckoutSubmission(checkoutId: string, submit: () => Promise<void>, onBusy: () => void) {
	return orderSubmitGate.run(() => withCheckoutTabLock(checkoutId, submit, onBusy));
}
