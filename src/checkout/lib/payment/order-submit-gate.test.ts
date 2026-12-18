import { describe, expect, it, vi } from "vitest";
import { createOrderSubmitGate } from "./order-submit-gate";

describe("the order submit gate", () => {
	it("runs the submission once for two clicks inside one task", async () => {
		const gate = createOrderSubmitGate();
		let finish: () => void = () => undefined;
		const complete = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));

		// Both handlers run before React has rendered the disabled button.
		const first = gate.run(complete);
		const second = gate.run(complete);

		expect(complete).toHaveBeenCalledTimes(1);
		expect(await second).toBe(false);
		expect(gate.running).toBe(true);

		finish();
		expect(await first).toBe(true);
		expect(gate.running).toBe(false);
	});

	it("opens again after a refused payment, so the customer can try once more", async () => {
		const gate = createOrderSubmitGate();
		const failing = vi.fn(async () => {
			throw new Error("refused");
		});
		await expect(gate.run(failing)).rejects.toThrow("refused");
		expect(gate.running).toBe(false);

		const retry = vi.fn(async () => undefined);
		expect(await gate.run(retry)).toBe(true);
		expect(retry).toHaveBeenCalledTimes(1);
	});

	it("refuses a second entry until the first has left", () => {
		const gate = createOrderSubmitGate();
		expect(gate.enter()).toBe(true);
		expect(gate.enter()).toBe(false);
		gate.leave();
		expect(gate.enter()).toBe(true);
	});
});
