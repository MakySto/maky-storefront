import { afterEach, describe, expect, it, vi } from "vitest";
import { withCheckoutTabLock } from "./checkout-tab-lock";
import { orderSubmitGate, runCheckoutSubmission } from "./order-submit-gate";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("checkout submissions in concurrent browser tabs", () => {
	it("refuses a second tab without queuing an action after the first tab finishes", async () => {
		const request = vi.fn(async (_id: string, _options: LockOptions, callback: LockGrantedCallback) =>
			callback(null),
		);
		vi.stubGlobal("navigator", { locks: { request } });
		const submit = vi.fn(async () => {});
		const busy = vi.fn();
		await runCheckoutSubmission("id", submit, busy);
		expect(request).toHaveBeenCalledExactlyOnceWith(
			"checkout-submit:id",
			{ ifAvailable: true },
			expect.any(Function),
		);
		expect(submit).not.toHaveBeenCalled();
		expect(busy).toHaveBeenCalledOnce();
		expect(orderSubmitGate.running).toBe(false);
	});

	it("holds the synchronous gate while the browser decides whether another tab is paying", async () => {
		let allow!: () => void;
		const decision = new Promise<void>((resolve) => (allow = resolve));
		vi.stubGlobal("navigator", {
			locks: {
				request: async (_id: string, _options: LockOptions, callback: LockGrantedCallback) => {
					await decision;
					return callback({} as Lock);
				},
			},
		});
		const submit = vi.fn(async () => {});
		const busy = vi.fn();
		const first = runCheckoutSubmission("id", submit, busy);
		expect(await runCheckoutSubmission("id", submit, busy)).toBe(false);
		expect(submit).not.toHaveBeenCalled();
		allow();
		await first;
		expect(submit).toHaveBeenCalledOnce();
		expect(busy).not.toHaveBeenCalled();
	});

	it("does not repeat a submission on a network failure inside the lock", async () => {
		vi.stubGlobal("navigator", {
			locks: {
				request: async (_id: string, _options: LockOptions, callback: LockGrantedCallback) =>
					callback({} as Lock),
			},
		});
		const submit = vi.fn(async () => {
			throw new Error("offline");
		});
		await expect(withCheckoutTabLock("id", submit, vi.fn())).rejects.toThrow("offline");
		expect(submit).toHaveBeenCalledOnce();
	});

	it.each([{}, { locks: { request: () => Promise.reject(new Error("unsupported")) } }])(
		"keeps the existing submit path where the lock API is unavailable",
		async (navigator) => {
			vi.stubGlobal("navigator", navigator);
			const submit = vi.fn(async () => {});
			await runCheckoutSubmission("id", submit, vi.fn());
			expect(submit).toHaveBeenCalledOnce();
		},
	);
});
