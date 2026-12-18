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
	it("never queues a submit or a rapid switch while the payment choice is being confirmed", async () => {
		const gate = createOrderSubmitGate();
		const previousWallet = gate.revision;
		let finishWrite!: () => void;
		let finishRead!: () => void;
		const write = new Promise<void>((resolve) => (finishWrite = resolve));
		const read = new Promise<void>((resolve) => (finishRead = resolve));
		const change = gate.run(async () => {
			await write;
			await read;
		});
		const submit = vi.fn(async () => undefined);
		const switchBack = vi.fn(async () => undefined);

		expect(await gate.run(submit)).toBe(false);
		expect(await gate.run(switchBack)).toBe(false);
		finishWrite();
		expect(await gate.run(submit)).toBe(false);
		finishRead();
		expect(await change).toBe(true);
		expect(gate.revision).not.toBe(previousWallet);
		expect(switchBack).not.toHaveBeenCalled();
		expect(submit).not.toHaveBeenCalled();

		expect(await gate.run(submit)).toBe(true);
		expect(submit).toHaveBeenCalledOnce();
	});

	it("invalidates an old wallet sheet even if a method change times out", async () => {
		const gate = createOrderSubmitGate();
		const previousWallet = gate.revision;
		await expect(gate.run(() => Promise.reject(new Error("timeout")))).rejects.toThrow("timeout");
		expect(gate.running).toBe(false);
		expect(gate.revision).not.toBe(previousWallet);
	});
});
