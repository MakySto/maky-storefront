/**
 * One order submission at a time, decided synchronously.
 *
 * A button disabled through React state is disabled from the next render on: two taps inside one frame both
 * reach the handler, and the second sent the completion again. The card flow has its own single flight
 * (`payInFlight`); cash on delivery, an order with nothing to pay and the shared submit had only the state.
 * Here the second call is refused before anything is sent.
 *
 * The gate opens again when the call that took it has ended, whatever its outcome: a refused payment can be
 * tried again, and an order placed in this tab does not close the gate for the next one.
 */
export function createOrderSubmitGate() {
	let running = false;
	const gate = {
		/** Whether a submission is on its way. */
		get running(): boolean {
			return running;
		},
		/** Takes the gate; `false` when a submission is already on its way. */
		enter(): boolean {
			if (running) return false;
			running = true;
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
