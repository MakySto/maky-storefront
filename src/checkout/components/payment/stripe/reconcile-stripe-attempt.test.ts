import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckoutFragment } from "@/checkout/graphql";
import { setCheckoutTransport, type CheckoutTransport } from "@/checkout/lib/checkout-transport";
import { readGatewayAnswer, readGatewayEvent } from "@/checkout/lib/payment/gateway-reading";
import { reconcileStripeAttempt } from "./reconcile-stripe-attempt";

const checkoutId = "checkout-1";
const transactionId = "transaction-1";

const checkout = (data: Partial<CheckoutFragment> = {}) =>
	({
		id: checkoutId,
		authorizeStatus: "NONE",
		chargeStatus: "NONE",
		totalPrice: { gross: { amount: 253.9, currency: "EUR" } },
		...data,
	}) as CheckoutFragment;
const paid = () => checkout({ authorizeStatus: "FULL", chargeStatus: "FULL" });

const processTransaction = vi.fn();
const answer = (type: string | null, id = transactionId, message = "") => ({
	ok: true as const,
	data: { transaction: { id }, transactionEvent: type ? { type, message } : null },
});
const wait = vi.fn(async (_ms: number) => {});
const run = (refresh: () => Promise<CheckoutFragment | null>, id: string | null = transactionId) =>
	reconcileStripeAttempt(checkoutId, id, refresh, { wait });

beforeEach(() => {
	processTransaction.mockReset();
	wait.mockClear();
	setCheckoutTransport({ processTransaction } as unknown as CheckoutTransport);
});

describe("what the payment app says about a transaction", () => {
	it("reads only the documented answers, and everything else as not read", () => {
		expect(readGatewayEvent("CHARGE_SUCCESS")).toBe("paid");
		expect(readGatewayEvent("AUTHORIZATION_SUCCESS")).toBe("paid");
		expect(readGatewayEvent("CHARGE_REQUEST")).toBe("processing");
		expect(readGatewayEvent("AUTHORIZATION_REQUEST")).toBe("processing");
		expect(readGatewayEvent("CHARGE_ACTION_REQUIRED")).toBe("notFinished");
		expect(readGatewayEvent("AUTHORIZATION_ACTION_REQUIRED")).toBe("notFinished");
		// The app could not read the payment from Stripe. It is not a refused card.
		expect(readGatewayEvent("CHARGE_FAILURE")).toBe("unread");
		expect(readGatewayEvent("AUTHORIZATION_FAILURE")).toBe("unread");
		expect(readGatewayEvent("CHARGE_FAILURE", "There is a problem with the request to Stripe API")).toBe(
			"unread",
		);
		// Stripe reported the payment as failed: the app's own words for `payment_intent.payment_failed`.
		expect(readGatewayEvent("CHARGE_FAILURE", "Payment intent failed")).toBe("notFinished");
		expect(readGatewayEvent("AUTHORIZATION_FAILURE", "Payment intent failed")).toBe("notFinished");
		// The words belong to a failure only.
		expect(readGatewayEvent("CHARGE_SUCCESS", "Payment intent failed")).toBe("paid");
		// Nothing a payment attempt can end in.
		expect(readGatewayEvent("REFUND_SUCCESS")).toBe("unread");
		expect(readGatewayEvent("CANCEL_SUCCESS")).toBe("unread");
		expect(readGatewayEvent(null)).toBe("unread");
	});
});

describe("a card payment that is not finished (N1)", () => {
	it.each(["CHARGE_ACTION_REQUIRED", "AUTHORIZATION_ACTION_REQUIRED"])(
		"lets the customer pay again after %s when the checkout holds nothing",
		async (type) => {
			processTransaction.mockResolvedValue(answer(type));
			const live = checkout();
			expect(await run(async () => live)).toEqual({ kind: "notPaid", checkout: live });
			expect(processTransaction).toHaveBeenCalledTimes(1);
			expect(processTransaction).toHaveBeenCalledWith({ id: transactionId });
		},
	);

	it.each([
		["a partial authorization", { authorizeStatus: "PARTIAL" }],
		["a partial charge", { chargeStatus: "PARTIAL" }],
	] as const)("stays unknown when the checkout shows %s", async (_name, state) => {
		processTransaction.mockResolvedValue(answer("CHARGE_ACTION_REQUIRED"));
		expect(await run(async () => checkout(state))).toEqual({ kind: "unknown" });
	});

	it("stays unknown when the checkout could not be read, or is another checkout", async () => {
		processTransaction.mockResolvedValue(answer("CHARGE_ACTION_REQUIRED"));
		expect(await run(async () => null)).toEqual({ kind: "unknown" });
		expect(await run(async () => checkout({ id: "another" }))).toEqual({ kind: "unknown" });
		expect(
			await run(async () => {
				throw new Error("network");
			}),
		).toEqual({ kind: "unknown" });
	});

	it("finishes on the payment the checkout shows, whatever the app says about this transaction", async () => {
		processTransaction.mockResolvedValue(answer("CHARGE_ACTION_REQUIRED"));
		const live = paid();
		expect(await run(async () => live)).toEqual({ kind: "authorized", checkout: live });
	});
});

describe("a payment whose first answer is no longer true", () => {
	const none = { amount: 0 };
	const all = { amount: 100 };
	const nothing = {
		authorizedAmount: none,
		authorizePendingAmount: none,
		chargedAmount: none,
		chargePendingAmount: none,
		refundedAmount: none,
		refundPendingAmount: none,
		canceledAmount: none,
		cancelPendingAmount: none,
	};
	const read = (type: string, amounts: object) =>
		readGatewayAnswer({ transaction: { ...nothing, ...amounts }, transactionEvent: { type } });

	it("may be paid again once its money went back in full", () => {
		expect(read("CHARGE_SUCCESS", { chargedAmount: all })).toBe("paid");
		expect(read("CHARGE_SUCCESS", { refundPendingAmount: all })).toBe("paid");
		expect(read("CHARGE_SUCCESS", { chargedAmount: { amount: 60 }, refundedAmount: { amount: 40 } })).toBe(
			"paid",
		);
		expect(read("CHARGE_SUCCESS", { refundedAmount: all })).toBe("notFinished");
		expect(read("AUTHORIZATION_SUCCESS", { canceledAmount: all })).toBe("notFinished");
	});

	it("may be paid again once Stripe gave up on a payment it was working on", () => {
		expect(read("CHARGE_REQUEST", { chargePendingAmount: all })).toBe("processing");
		expect(read("CHARGE_REQUEST", {})).toBe("notFinished");
		// Nothing else is read from an empty transaction.
		expect(read("CHARGE_SUCCESS", {})).toBe("paid");
		expect(read("CHARGE_FAILURE", {})).toBe("unread");
		expect(readGatewayAnswer({ transaction: null, transactionEvent: null })).toBe("unread");
	});
});

describe("a payment the bank refused, reported by the webhook before the customer is back", () => {
	const refused = () => answer("CHARGE_FAILURE", transactionId, "Payment intent failed");

	it("lets the customer pay again at once: Saleor keeps answering with that event and never asks the app", async () => {
		processTransaction.mockResolvedValue(refused());
		const live = checkout();
		expect(await run(async () => live)).toEqual({ kind: "notPaid", checkout: live });
		expect(processTransaction).toHaveBeenCalledTimes(1);
		expect(wait).not.toHaveBeenCalled();
	});

	it("still goes by the checkout: money it holds is never offered to be paid again", async () => {
		processTransaction.mockResolvedValue(refused());
		const live = paid();
		expect(await run(async () => live)).toEqual({ kind: "authorized", checkout: live });
		expect(await run(async () => checkout({ authorizeStatus: "PARTIAL" }))).toEqual({ kind: "unknown" });
	});
});

describe("an answer the payment app could not give (N2)", () => {
	it("never reads a failure as a refused card: it asks again, and then the result is unknown", async () => {
		processTransaction.mockResolvedValue(answer("CHARGE_FAILURE"));
		expect(await run(async () => checkout())).toEqual({ kind: "unknown" });
		expect(processTransaction).toHaveBeenCalledTimes(3);
		expect(wait.mock.calls.map(([ms]) => ms)).toEqual([1000, 2500]);
	});

	it("takes the answer that comes on a later try", async () => {
		processTransaction
			.mockResolvedValueOnce(answer("AUTHORIZATION_FAILURE"))
			.mockResolvedValueOnce(answer("AUTHORIZATION_SUCCESS"));
		const live = checkout({ authorizeStatus: "FULL" });
		const refresh = vi.fn().mockResolvedValueOnce(checkout()).mockResolvedValueOnce(live);
		expect(await run(refresh)).toEqual({ kind: "authorized", checkout: live });
		expect(processTransaction).toHaveBeenCalledTimes(2);
		expect(wait.mock.calls.map(([ms]) => ms)).toEqual([1000]);

		processTransaction.mockReset();
		processTransaction
			.mockResolvedValueOnce(answer("CHARGE_FAILURE"))
			.mockResolvedValueOnce(answer("CHARGE_ACTION_REQUIRED"));
		const unpaid = checkout();
		expect(await run(async () => unpaid)).toEqual({ kind: "notPaid", checkout: unpaid });
	});

	it("does not wait for the app once the checkout itself shows the payment", async () => {
		processTransaction.mockResolvedValue(answer("CHARGE_FAILURE"));
		const live = paid();
		expect(await run(async () => live)).toEqual({ kind: "authorized", checkout: live });
		expect(processTransaction).toHaveBeenCalledTimes(1);
		expect(wait).not.toHaveBeenCalled();
	});

	it.each([
		["a request that fails", () => processTransaction.mockRejectedValue(new Error("Failed to fetch"))],
		["a refused request", () => processTransaction.mockResolvedValue({ ok: false, error: "nope" })],
		[
			"an answer about another transaction",
			() => processTransaction.mockResolvedValue(answer("CHARGE_ACTION_REQUIRED", "another")),
		],
		["an answer without an event", () => processTransaction.mockResolvedValue(answer(null))],
	])("asks again after %s and never calls the payment not made", async (_name, arrange) => {
		arrange();
		expect(await run(async () => checkout())).toEqual({ kind: "unknown" });
		expect(processTransaction).toHaveBeenCalledTimes(3);
	});

	it("still finishes on a checkout that shows the payment when the app cannot be read", async () => {
		processTransaction.mockRejectedValue(new Error("Failed to fetch"));
		const live = paid();
		expect(await run(async () => live)).toEqual({ kind: "authorized", checkout: live });
	});
});

describe("a payment that went through or is still running", () => {
	it("gives the checkout a moment to show a payment the app has just recorded", async () => {
		processTransaction.mockResolvedValue(answer("CHARGE_SUCCESS"));
		const live = paid();
		const refresh = vi.fn().mockResolvedValueOnce(checkout()).mockResolvedValueOnce(live);
		expect(await run(refresh)).toEqual({ kind: "authorized", checkout: live });
		expect(refresh).toHaveBeenCalledTimes(2);
		expect(wait).toHaveBeenCalledTimes(1);
	});

	it("is unknown, never unpaid, when the checkout does not show a payment the app calls made", async () => {
		processTransaction.mockResolvedValue(answer("CHARGE_SUCCESS"));
		expect(await run(async () => checkout())).toEqual({ kind: "unknown" });
	});

	it("is unknown while Stripe is still processing", async () => {
		processTransaction.mockResolvedValue(answer("CHARGE_REQUEST"));
		const refresh = vi.fn().mockResolvedValue(checkout());
		expect(await run(refresh)).toEqual({ kind: "unknown" });
		expect(processTransaction).toHaveBeenCalledTimes(1);
		expect(refresh).toHaveBeenCalledTimes(1);
	});

	it.each([
		["AUTHORIZATION_REQUEST", "NONE"],
		["CHARGE_REQUEST", "FULL"],
	] as const)("allows only completion when pending %s covers the order", async (type, chargeStatus) => {
		processTransaction.mockResolvedValue(answer(type));
		const live = checkout({ authorizeStatus: "FULL", chargeStatus });
		// FULL can include pending funds: no new charge, let the Order report the final status.
		expect(await run(async () => live)).toEqual({ kind: "authorized", checkout: live });
		expect(processTransaction).toHaveBeenCalledOnce();
	});

	it("does not take a fully covered zero total for a card payment", async () => {
		processTransaction.mockResolvedValue(answer("CHARGE_SUCCESS"));
		const free = checkout({
			authorizeStatus: "FULL",
			totalPrice: { gross: { amount: 0, currency: "EUR" } },
		} as Partial<CheckoutFragment>);
		expect(await run(async () => free)).toEqual({ kind: "unknown" });
	});
});

describe("an attempt without a stored transaction", () => {
	it("asks the payment app nothing and reads the checkout alone", async () => {
		const live = paid();
		expect(await run(async () => live, null)).toEqual({ kind: "authorized", checkout: live });
		expect(await run(async () => checkout(), null)).toEqual({ kind: "unknown" });
		expect(processTransaction).not.toHaveBeenCalled();
	});
});
