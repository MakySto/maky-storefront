import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCheckoutTransport, type CheckoutTransport } from "@/checkout/lib/checkout-transport";
import { clearPaymentCompleting, consumePaymentCompletionError } from "./checkout-payment-completion";
import { finalizeCheckoutOrder } from "./finalize-checkout-order";
import { clearOrderVerification, needsOrderVerification } from "./order-verification";

/**
 * What the caller is told when an order was not placed. The two kinds of "no" lead to different screens:
 * a refusal Saleor gave is shown with its reason on the step, a request without an answer is verified first.
 */
const id = "finalize-checkout";
const completeCheckout = vi.fn();

beforeEach(() => {
	completeCheckout.mockReset();
	setCheckoutTransport({ completeCheckout } as unknown as CheckoutTransport);
});
afterEach(() => {
	clearOrderVerification(id);
	clearPaymentCompleting();
	consumePaymentCompletionError();
});

describe("an order that was not placed", () => {
	it("passes a refusal on with its reason and asks for no verification", async () => {
		completeCheckout.mockResolvedValue({ ok: false, error: "Tovar už nie je na sklade." });
		const result = await finalizeCheckoutOrder(id, "sk-eur");
		expect(result).toMatchObject({ ok: false, error: "Tovar už nie je na sklade." });
		expect(result).not.toHaveProperty("unconfirmed");
		expect(needsOrderVerification(id)).toBe(false);
		// The step that mounts again after the processing screen reads the reason from here.
		expect(consumePaymentCompletionError()).toBe("Tovar už nie je na sklade.");
	});

	it("says so when the request got no answer, and keeps the verification", async () => {
		completeCheckout.mockResolvedValue({ ok: false, unconfirmed: true, error: "Zatiaľ nevieme potvrdiť." });
		expect(await finalizeCheckoutOrder(id, "sk-eur")).toMatchObject({ ok: false, unconfirmed: true });
		expect(needsOrderVerification(id)).toBe(true);
		expect(consumePaymentCompletionError()).toBeNull();
	});

	it("treats a request that failed on the way as unanswered", async () => {
		completeCheckout.mockRejectedValue(new Error("Failed to fetch"));
		expect(await finalizeCheckoutOrder(id, "sk-eur")).toMatchObject({ ok: false, unconfirmed: true });
		expect(needsOrderVerification(id)).toBe(true);
	});
});
