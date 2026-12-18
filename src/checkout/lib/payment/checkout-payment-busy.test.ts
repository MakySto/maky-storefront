import { afterEach, describe, expect, it, vi } from "vitest";
import {
	abortCheckoutPaymentFlow,
	isCheckoutPaymentBusy,
	setCheckoutPaymentBusy,
	subscribeCheckoutPaymentBusy,
} from "./checkout-payment-completion";

afterEach(() => setCheckoutPaymentBusy(false));

describe("the payment-in-progress flag", () => {
	it("tells its readers once per change", () => {
		const listener = vi.fn();
		const unsubscribe = subscribeCheckoutPaymentBusy(listener);

		expect(isCheckoutPaymentBusy()).toBe(false);
		setCheckoutPaymentBusy(true);
		setCheckoutPaymentBusy(true);
		expect(isCheckoutPaymentBusy()).toBe(true);
		expect(listener).toHaveBeenCalledTimes(1);

		setCheckoutPaymentBusy(false);
		expect(listener).toHaveBeenCalledTimes(2);

		unsubscribe();
		setCheckoutPaymentBusy(true);
		expect(listener).toHaveBeenCalledTimes(2);
	});

	it("is dropped when the payment flow is aborted", () => {
		setCheckoutPaymentBusy(true);
		abortCheckoutPaymentFlow();
		expect(isCheckoutPaymentBusy()).toBe(false);
	});
});
