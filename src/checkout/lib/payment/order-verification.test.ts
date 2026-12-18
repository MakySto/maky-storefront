import { afterEach, describe, expect, it, vi } from "vitest";
import {
	checkOrderAfterInterruption,
	clearOrderVerification,
	endOrderVerificationOnLeave,
	needsOrderVerification,
	requireOrderVerification,
	subscribeOrderVerification,
	verifiedCheckoutAction,
	verifyOrderAttempt,
} from "./order-verification";
import type { ServerCheckout } from "@/checkout/lib/checkout-types";

const id = "test-cart";
const live = (amount: number, data: Partial<ServerCheckout> = {}) =>
	({
		id,
		lines: [{}],
		chargeStatus: "NONE",
		authorizeStatus: "NONE",
		shippingMethods: [],
		totalPrice: { gross: { amount, currency: "EUR" } },
		...data,
	}) as ServerCheckout;

describe("lost order reply", () => {
	afterEach(() => {
		clearOrderVerification(id);
		vi.useRealTimers();
		vi.restoreAllMocks();
	});
	it("does not offer completion when the selected COD method has lost its base delivery", () => {
		const checkout = live(100, {
			authorizeStatus: "FULL",
			deliveryMethod: { id: "cod" },
			shippingMethods: [
				{
					id: "cod",
					name: "COD",
					price: { amount: 3, currency: "EUR" },
					metadata: [{ key: "maky_cod_for", value: "missing" }],
				},
			],
		});
		expect(verifiedCheckoutAction(id, checkout)).toBe("unknown");
		expect(verifiedCheckoutAction(id, checkout, true)).toBe("unknown");
	});
	it.each(["placed", "unknown", "open"] as const)(
		"rechecks before reopening a free order if a slow submission ends %s",
		async (status) => {
			vi.useFakeTimers();
			const first = { status: "open", checkout: live(0) };
			const last =
				status === "open" ? first : status === "placed" ? { status, orderId: "order" } : { status };
			const find = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(last);
			const result = checkOrderAfterInterruption(id, find);
			await vi.advanceTimersByTimeAsync(2499);
			expect(find).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(1);
			expect(await result).toEqual(last);
			expect(find.mock.calls).toEqual([[id], [id]]);
		},
	);
	it("does not delay a known order or poll an unconfirmed card", async () => {
		for (const lookup of [
			{ status: "placed", orderId: "known" },
			{ status: "open", checkout: live(70) },
			{ status: "unknown" },
		]) {
			const find = vi.fn().mockResolvedValue(lookup);
			expect(await checkOrderAfterInterruption(id, find)).toBe(lookup);
			expect(find).toHaveBeenCalledTimes(1);
		}
	});
	it("survives a reload while the request was in flight, scoped to this checkout", () => {
		sessionStorage.setItem("checkout:verify-order:" + id, "1");
		expect(needsOrderVerification(id)).toBe(true);
		expect(needsOrderVerification("another")).toBe(false);
	});
	it("keeps the gate shut on network loss even if storage is unavailable", async () => {
		vi.spyOn(sessionStorage, "setItem").mockImplementation(() => {
			throw Error("storage disabled");
		});
		const send = vi.fn().mockRejectedValue(new Error("network"));
		const seen: boolean[] = [];
		const unsubscribe = subscribeOrderVerification(() => {
			seen.push(needsOrderVerification(id));
		});
		expect(await verifyOrderAttempt(id, send)).toMatchObject({ ok: false, unconfirmed: true });
		expect(needsOrderVerification(id)).toBe(true);
		expect(await verifyOrderAttempt(id, send)).toMatchObject({ ok: false, unconfirmed: true });
		expect(send).toHaveBeenCalledTimes(1);
		unsubscribe();
		expect(seen.at(-1)).toBe(true);
	});
	it("ends for the next page load only, when the page is left for the order or a checkout that is gone", () => {
		requireOrderVerification(id);
		const notified = vi.fn();
		const unsubscribe = subscribeOrderVerification(notified);
		endOrderVerificationOnLeave(id);
		unsubscribe();
		// This page keeps the screen until it unloads (nothing is told to render the checkout again)...
		expect(notified).not.toHaveBeenCalled();
		expect(needsOrderVerification(id)).toBe(true);
		// ...and the page that loads next finds nothing to verify.
		expect(sessionStorage.getItem("checkout:verify-order:" + id)).toBeNull();
	});
	it("allows an explicit retry after a definitive refusal", async () => {
		await verifyOrderAttempt(id, async () => ({ ok: false, error: "rejected" }));
		expect(needsOrderVerification(id)).toBe(false);
		expect(await verifyOrderAttempt(id, async () => ({ ok: true, orderId: "order" }))).toEqual({
			ok: true,
			orderId: "order",
		});
		expect(needsOrderVerification(id)).toBe(false);
	});
	it("does not complete an order a second time on an ambiguous response", async () => {
		const result = await verifyOrderAttempt(id, async () => ({
			ok: false,
			error: "unknown",
			unconfirmed: true,
		}));
		expect(result.ok).toBe(false);
		const submit = vi.fn();
		await verifyOrderAttempt(id, submit);
		expect(submit).not.toHaveBeenCalled();
	});
	it("marks an interrupted card attempt before checkoutComplete as unresolved", () => {
		requireOrderVerification(id);
		expect(needsOrderVerification(id)).toBe(true);
		expect(verifiedCheckoutAction(id, live(100))).toBe("unknown");
		expect(verifiedCheckoutAction(id, live(100, { authorizeStatus: "FULL" }))).toBe("authorized");
	});
	it("never infers an order from a missing, different or partly paid checkout", () => {
		expect(verifiedCheckoutAction(id, null)).toBe("unknown");
		expect(verifiedCheckoutAction(id, live(0, { id: "other" }))).toBe("unknown");
		expect(verifiedCheckoutAction(id, live(0, { lines: [] }))).toBe("unknown");
		expect(verifiedCheckoutAction(id, live(0, { chargeStatus: "PARTIAL" }))).toBe("unknown");
		expect(verifiedCheckoutAction(id, live(0))).toBe("review");
		expect(verifiedCheckoutAction(id, live(0), true)).toBe("unknown");
		expect(verifiedCheckoutAction(id, live(0, { authorizeStatus: "FULL" }), true)).toBe("unknown");
		expect(verifiedCheckoutAction(id, live(0, { authorizeStatus: "FULL" }))).toBe("review");
	});
});
