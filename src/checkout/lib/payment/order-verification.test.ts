import { afterEach, describe, expect, it, vi } from "vitest";
import {
	clearOrderVerification,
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
		vi.restoreAllMocks();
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
		expect(verifiedCheckoutAction(id, live(0, { authorizeStatus: "FULL" }))).toBe("review");
	});
});
