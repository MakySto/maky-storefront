import { afterEach, expect, it, vi } from "vitest";
import {
	consumePaymentCompletionError,
	isPaymentCompleting,
	markPaymentCompleting,
} from "@/checkout/lib/payment/checkout-payment-completion";
import {
	getStoredStripeTransactionId,
	storeStripeTransactionId,
} from "@/checkout/lib/payment/stripe-transaction-storage";
import { reportStripeReturnFailure } from "./report-stripe-return-failure";
import { clearStripeReturnUrlParams } from "./clear-stripe-return-url";

vi.mock("./clear-stripe-return-url", () => ({ clearStripeReturnUrlParams: vi.fn() }));

afterEach(() => {
	sessionStorage.clear();
});

it("hands an interrupted return to the shell once and leaves no failure for a later visit", () => {
	const onError = vi.fn();
	markPaymentCompleting("id");
	storeStripeTransactionId("txn", "id");
	reportStripeReturnFailure("Cancelled", onError);
	expect(clearStripeReturnUrlParams).toHaveBeenCalledOnce();
	expect(isPaymentCompleting("id")).toBe(false);
	expect(getStoredStripeTransactionId("id")).toBeNull();
	expect(onError).toHaveBeenCalledExactlyOnceWith("Cancelled");
	expect(consumePaymentCompletionError()).toBeNull();
});
