import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Stripe, type StripeElements } from "@stripe/stripe-js";
import { type CheckoutFragment } from "@/checkout/graphql";
import { type CheckoutPaymentMessages } from "@/checkout/hooks/use-checkout-payment-messages";
import { setCheckoutTransport, type CheckoutTransport } from "@/checkout/lib/checkout-transport";
import {
	executeStripeCheckoutPayment,
	shouldReportWalletFailure,
} from "@/checkout/components/payment/stripe/execute-stripe-checkout-payment";
import { completeCodOrderCheckout } from "./complete-cod-order-checkout";
import { completeFreeOrderCheckout } from "./complete-free-order-checkout";
import { finalizeCheckoutOrder } from "./finalize-checkout-order";
import { getCheckoutPaymentLibMessages } from "./gateway-messages";
import { hasPaymentQuote, samePaymentTerms } from "./payment-quote";
import { abortCheckoutPaymentFlow, clearPaymentCompleting } from "./checkout-payment-completion";
import { clearStripeTransactionId, getStoredStripeTransactionId } from "./stripe-transaction-storage";
import { clearOrderVerification, needsOrderVerification } from "./order-verification";
import { reconcileStripeAttempt } from "@/checkout/components/payment/stripe/reconcile-stripe-attempt";
import { STRIPE_GATEWAY_ID } from "./providers/stripe";

vi.mock("./finalize-checkout-order", () => ({ finalizeCheckoutOrder: vi.fn() }));

// The two methods deliberately have the same price. Checking only the total cannot catch a stale choice.
const quote = (method: "online" | "cod", amount = 100, currency = "EUR") =>
	({
		id: "checkout",
		channel: { slug: "sk-eur" },
		isShippingRequired: true,
		deliveryMethod: { id: method },
		shippingMethods: [
			{ id: "online", price: { amount: 5, currency } },
			{ id: "cod", price: { amount: 5, currency }, metadata: [{ key: "maky_cod_for", value: "online" }] },
		],
		totalPrice: { gross: { amount, currency } },
		authorizeStatus: amount === 0 ? "FULL" : "NONE",
		chargeStatus: "NONE",
		availablePaymentGateways: [{ id: STRIPE_GATEWAY_ID, name: "Stripe" }],
	}) as CheckoutFragment;

const billing = {
	billingData: { countryCode: "SK" as const, formData: {} },
	sameAsBilling: true,
	hasShippingAddress: true,
	shippingAddress: null,
	userAddresses: undefined,
	authenticated: false,
	preserveBilling: true,
};

const transport: CheckoutTransport = {
	fetchCheckout: vi.fn(),
	updateBillingAddress: vi.fn(),
	initializePaymentGateways: vi.fn(),
	initializeTransaction: vi.fn(),
	processTransaction: vi.fn(),
	completeCheckout: vi.fn(),
	completeCodCheckout: vi.fn(),
	findPlacedOrder: vi.fn(),
};

beforeEach(() => {
	vi.resetAllMocks();
	setCheckoutTransport(transport);
	vi.mocked(finalizeCheckoutOrder).mockResolvedValue({ ok: true, orderId: "test" });
});

afterEach(() => {
	clearOrderVerification("checkout");
	clearPaymentCompleting();
	clearStripeTransactionId();
	sessionStorage.clear();
	vi.unstubAllGlobals();
});

describe("the confirmed payment choice", () => {
	it("requires an identified checkout, shipping choice, finite total and currency", () => {
		const shown = quote("online");
		expect(hasPaymentQuote(shown, null)).toBe(false);
		expect(hasPaymentQuote(shown, { ...shown, id: "different" })).toBe(false);
		expect(hasPaymentQuote(shown, { ...shown, deliveryMethod: null })).toBe(false);
		expect(hasPaymentQuote(shown, quote("online", Number.NaN))).toBe(false);
		expect(hasPaymentQuote(shown, quote("online", Infinity))).toBe(false);
		expect(hasPaymentQuote(shown, quote("online", -1))).toBe(false);
		expect(hasPaymentQuote(shown, quote("online", 100, ""))).toBe(false);
		expect(hasPaymentQuote(shown, quote("cod", 0))).toBe(true);
		expect(hasPaymentQuote(shown, { ...shown, isShippingRequired: false, deliveryMethod: null })).toBe(true);
	});

	it("detects a changed method even with no surcharge, in both directions", () => {
		expect(samePaymentTerms(quote("online"), quote("cod"))).toBe(false);
		expect(samePaymentTerms(quote("cod"), quote("online"))).toBe(false);
		expect(samePaymentTerms(quote("online"), quote("online"))).toBe(true);
	});

	it.each([
		["failed read", null],
		["switch to online", quote("online")],
		["one cent increase", quote("cod", 100.01)],
		["different currency", quote("cod", 100, "CZK")],
	] as const)("does not complete cash on delivery after %s", async (_, live) => {
		const result = await completeCodOrderCheckout({
			...billing,
			checkout: quote("cod"),
			refreshCheckout: async () => live,
		});
		expect(result.ok).toBe(false);
		expect(finalizeCheckoutOrder).not.toHaveBeenCalled();
	});

	it("only completes the confirmed cash-on-delivery total once", async () => {
		const result = await completeCodOrderCheckout({
			...billing,
			checkout: quote("cod"),
			refreshCheckout: async () => quote("cod"),
		});
		expect(result.ok).toBe(true);
		expect(finalizeCheckoutOrder).toHaveBeenCalledExactlyOnceWith("checkout", "sk-eur", {
			kind: "cod",
			terms: { currency: "EUR", deliveryMethodId: "cod" },
			expectedAmount: 100,
		});
	});

	it.each([
		["missing", null],
		["changed to a positive amount", quote("online", 1)],
		["changed method", quote("cod", 0)],
		["changed currency", quote("online", 0, "CZK")],
	] as const)("does not complete a free order if the live quote is %s", async (_, live) => {
		const result = await completeFreeOrderCheckout({
			...billing,
			checkout: quote("online", 0),
			refreshCheckout: async () => live,
		});
		expect(result.ok).toBe(false);
		expect(finalizeCheckoutOrder).not.toHaveBeenCalled();
	});

	it("completes a verified free order without a gateway call", async () => {
		const result = await completeFreeOrderCheckout({
			...billing,
			checkout: quote("online", 0),
			refreshCheckout: async () => quote("online", 0),
		});
		expect(result.ok).toBe(true);
		expect(finalizeCheckoutOrder).toHaveBeenCalledExactlyOnceWith("checkout", "sk-eur", {
			kind: "free",
			terms: { currency: "EUR", deliveryMethodId: "online" },
		});
		expect(transport.initializeTransaction).not.toHaveBeenCalled();
	});
});

describe.each([
	{ surface: "paymentElement", changeType: "card" },
	{ surface: "expressCheckout", expressPaymentType: "apple_pay" },
] as const)("Stripe $surface", (paymentMethodContext) => {
	it.each([
		["same amount on delivery", quote("cod")],
		["one cent difference", quote("online", 100.01)],
		["changed currency", quote("online", 100, "CZK")],
		[
			"gateway no longer available",
			{ ...quote("online"), availablePaymentGateways: [] as CheckoutFragment["availablePaymentGateways"] },
		],
		["already authorized in another tab", { ...quote("online"), authorizeStatus: "FULL" }],
		["partial authorization", { ...quote("online"), authorizeStatus: "PARTIAL" }],
		["partial charge", { ...quote("online"), chargeStatus: "PARTIAL" }],
		["missing quote", null],
	] as const)("stops before opening a transaction for %s", async (_, live) => {
		const submit = vi.fn();
		const confirmPayment = vi.fn();
		const messages = getCheckoutPaymentLibMessages();
		const result = await executeStripeCheckoutPayment({
			checkout: quote("online"),
			refreshCheckout: async () => live,
			billing,
			elements: { submit } as unknown as StripeElements,
			stripe: { confirmPayment } as unknown as Stripe,
			paymentMethodContext,
			searchParams: new URLSearchParams(),
			messages: messages as unknown as CheckoutPaymentMessages,
		});
		expect(result.ok).toBe(false);
		expect(submit).not.toHaveBeenCalled();
		expect(transport.initializeTransaction).not.toHaveBeenCalled();
		expect(confirmPayment).not.toHaveBeenCalled();
		expect(finalizeCheckoutOrder).not.toHaveBeenCalled();
	});

	it.each([
		["the whole order", "FULL", "FULL", "held"],
		["a part of the order", "PARTIAL", "PARTIAL", "held in part"],
	] as const)(
		"shows the payment a checkout already holds for %s, found by the page or by the server",
		async (_, authorizeStatus, chargeStatus, message) => {
			const paid = { ...quote("online"), authorizeStatus, chargeStatus } as CheckoutFragment;
			const confirmPayment = vi.fn();
			const pay = (live: CheckoutFragment) =>
				executeStripeCheckoutPayment({
					checkout: quote("online"),
					refreshCheckout: async () => live,
					billing,
					elements: { submit: async () => ({}), getElement: () => ({}) } as unknown as StripeElements,
					stripe: { confirmPayment } as unknown as Stripe,
					paymentMethodContext,
					searchParams: new URLSearchParams(),
					messages: {
						authorizedBody: "held",
						partialCoverage: "held in part",
					} as unknown as CheckoutPaymentMessages,
				});
			const expected = { ok: false, kind: "error", message, checkout: paid };

			expect(await pay(paid)).toEqual(expected);
			expect(transport.initializeTransaction).not.toHaveBeenCalled();

			// The page saw nothing; the server asked about the attempt the checkout remembers.
			vi.mocked(transport.initializeTransaction).mockResolvedValue({
				ok: false,
				code: "FINAL_STATE_UNCONFIRMED",
				error: "server",
				checkout: paid,
			});
			const result = await pay(quote("online"));
			expect(result).toEqual(expected);
			// Apple Pay and Google Pay must not be asked for another payment.
			expect(shouldReportWalletFailure("checkout", result)).toBe(false);
			expect(confirmPayment).not.toHaveBeenCalled();
		},
	);

	it("sends the customer to verification when nobody can say what became of an earlier attempt", async () => {
		const confirm = vi.fn(async () => ({}));
		const pay = stripeAttempt(confirm);
		vi.mocked(transport.initializeTransaction).mockResolvedValue({
			ok: false,
			unconfirmed: true,
			error: "server",
		});
		expect(await pay()).toEqual({ ok: false, kind: "error", message: "recheck" });
		expect(needsOrderVerification("checkout")).toBe(true);
		expect(confirm).not.toHaveBeenCalled();
	});

	// These exercise the storefront's integration with a simulated SDK. No card, network
	// request, bank challenge, or real transaction is involved.
	function stripeAttempt(confirmPayment: () => Promise<object>, authorized = true) {
		vi.stubGlobal("window", { location: { origin: "https://shop.invalid", pathname: "/checkout" } });
		vi.mocked(transport.initializeTransaction).mockResolvedValue({
			ok: true,
			data: { transaction: { id: "txn" }, data: { paymentIntent: { stripeClientSecret: "test" } } },
		});
		vi.mocked(transport.processTransaction).mockResolvedValue({
			ok: true,
			data: { transaction: { id: "txn" } },
		});

		return () =>
			executeStripeCheckoutPayment({
				checkout: quote("online"),
				refreshCheckout: async () =>
					authorized && vi.mocked(transport.processTransaction).mock.calls.length > 0
						? { ...quote("online"), authorizeStatus: "FULL" }
						: quote("online"),
				billing,
				elements: { submit: async () => ({}), getElement: () => ({}) } as unknown as StripeElements,
				stripe: { confirmPayment } as unknown as Stripe,
				paymentMethodContext,
				searchParams: new URLSearchParams("checkout=checkout&step=shipping"),
				messages: {
					...getCheckoutPaymentLibMessages(),
					orderUnconfirmed: "recheck",
				} as unknown as CheckoutPaymentMessages,
			});
	}

	it("submits a single transaction with a return URL for the active checkout and transaction", async () => {
		const confirm = vi.fn(async () => ({}));
		const pay = stripeAttempt(confirm);
		expect(await Promise.all([pay(), pay()])).toEqual([{ ok: true }, { ok: true }]);
		expect(transport.initializeTransaction).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ checkoutId: "checkout", amount: 100 }),
			{ currency: "EUR", deliveryMethodId: "online" },
		);
		expect(confirm).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				confirmParams: expect.objectContaining({
					return_url:
						"https://shop.invalid/checkout?checkout=checkout&step=payment&processingPayment=true&transaction=txn",
				}),
			}),
		);
		expect(transport.processTransaction).toHaveBeenCalledExactlyOnceWith({ id: "txn" });
		expect(finalizeCheckoutOrder).toHaveBeenCalledExactlyOnceWith("checkout", "sk-eur");
		expect(getStoredStripeTransactionId()).toBeNull();
	});

	it("does not finalize a declined card or cancelled confirmation", async () => {
		const pay = stripeAttempt(async () => ({ error: { type: "card_error", message: "declined" } }));
		const result = await pay();
		expect(result).toEqual({ ok: false, kind: "error", message: "declined" });
		expect(shouldReportWalletFailure("checkout", result)).toBe(true);
		expect(transport.processTransaction).not.toHaveBeenCalled();
		expect(finalizeCheckoutOrder).not.toHaveBeenCalled();
	});

	it("blocks a second authorization while the server is still settling the first", async () => {
		const pay = stripeAttempt(async () => ({}), false);
		// Stripe is still working on the payment: nothing to wait for, the customer verifies.
		vi.mocked(transport.processTransaction).mockResolvedValue({
			ok: true,
			data: { transaction: { id: "txn" }, transactionEvent: { type: "CHARGE_REQUEST" } },
		});
		expect(await pay()).toEqual({ ok: false, kind: "error", message: "recheck" });
		expect(needsOrderVerification("checkout")).toBe(true);
		// The verification screen asks about this transaction again, so its id stays.
		expect(getStoredStripeTransactionId()).toBe("txn");
		expect((await pay()).ok).toBe(false);
		expect(transport.initializeTransaction).toHaveBeenCalledOnce();
		expect(transport.processTransaction).toHaveBeenCalledOnce();
		expect(finalizeCheckoutOrder).not.toHaveBeenCalled();
	});

	it.each([
		["could not read the payment", "CHARGE_FAILURE"],
		["reads the payment as not made", "CHARGE_ACTION_REQUIRED"],
	])(
		"never offers a new payment right after Stripe confirmed one, when the payment app %s",
		async (_, type) => {
			vi.useFakeTimers();
			try {
				const pay = stripeAttempt(async () => ({}), false);
				vi.mocked(transport.processTransaction).mockResolvedValue({
					ok: true,
					data: { transaction: { id: "txn" }, transactionEvent: { type } },
				});
				const attempt = pay();
				await vi.advanceTimersByTimeAsync(5000);
				// Neither "the bank declined" nor "try again": the result is verified first.
				expect(await attempt).toEqual({ ok: false, kind: "error", message: "recheck" });
				expect(needsOrderVerification("checkout")).toBe(true);
				expect(getStoredStripeTransactionId()).toBe("txn");
				expect(finalizeCheckoutOrder).not.toHaveBeenCalled();
			} finally {
				vi.useRealTimers();
			}
		},
	);

	it("shows the reason on the paid checkout when Saleor refuses the order after the payment", async () => {
		vi.mocked(finalizeCheckoutOrder).mockResolvedValue({ ok: false, error: "Tovar už nie je na sklade." });
		const pay = stripeAttempt(async () => ({}));
		const result = await pay();
		expect(shouldReportWalletFailure("checkout", result)).toBe(false);
		expect(result).toEqual({
			ok: false,
			kind: "error",
			message: "Tovar už nie je na sklade.",
			checkout: { ...quote("online"), authorizeStatus: "FULL" },
		});
		// A refusal Saleor did give needs no verification: the step shows it next to "finish the order".
		expect(needsOrderVerification("checkout")).toBe(false);
		expect(transport.initializeTransaction).toHaveBeenCalledOnce();
	});

	it("asks the customer to verify when the order request got no answer after the payment", async () => {
		vi.mocked(finalizeCheckoutOrder).mockResolvedValue({ ok: false, unconfirmed: true, error: "lost" });
		const pay = stripeAttempt(async () => ({}));
		const result = await pay();
		expect(shouldReportWalletFailure("checkout", result)).toBe(false);
		expect(result).toEqual({ ok: false, kind: "error", message: "recheck" });
		expect(needsOrderVerification("checkout")).toBe(true);
	});

	it.each([
		["Stripe connection error", async () => ({ error: { type: "api_connection_error" } })],
		[
			"unreachable issuer",
			async () => {
				throw new Error("offline");
			},
		],
		[
			"authentication still open in a bank app",
			async () => ({ error: { type: "card_error", payment_intent: { status: "requires_action" } } }),
		],
		[
			"pending payment",
			async () => ({ error: { type: "api_error", payment_intent: { status: "processing" } } }),
		],
	] as const)("holds the payment for manual verification after %s", async (_, confirm) => {
		const pay = stripeAttempt(confirm);
		expect(await pay()).toEqual({ ok: false, kind: "error", message: "recheck" });
		expect(needsOrderVerification("checkout")).toBe(true);
		expect(getStoredStripeTransactionId()).toBe("txn");
		expect((await pay()).ok).toBe(false);
		expect(transport.initializeTransaction).toHaveBeenCalledOnce();
		expect(transport.processTransaction).not.toHaveBeenCalled();
		expect(finalizeCheckoutOrder).not.toHaveBeenCalled();
	});

	it("allows a new attempt after a cancelled verification with no authorization", async () => {
		const pay = stripeAttempt(async () => ({
			error: { type: "card_error", message: "cancelled", payment_intent: { status: "canceled" } },
		}));
		expect((await pay()).ok).toBe(false);
		expect(needsOrderVerification("checkout")).toBe(false);
		expect(getStoredStripeTransactionId()).toBeNull();
		expect(transport.processTransaction).not.toHaveBeenCalled();
		expect(finalizeCheckoutOrder).not.toHaveBeenCalled();
	});

	it("reconciles an interruption after authorization without a second transaction", async () => {
		const pay = stripeAttempt(async () => {
			abortCheckoutPaymentFlow();
			return {};
		});
		expect(await pay()).toEqual({ ok: false, kind: "error", message: "recheck" });
		expect(transport.initializeTransaction).toHaveBeenCalledOnce();
		expect(transport.processTransaction).toHaveBeenCalledExactlyOnceWith({ id: "txn" });
		expect(finalizeCheckoutOrder).not.toHaveBeenCalled();
	});
});

const noWait = async () => {};

describe("Stripe after redirect or reload", () => {
	it("reads the checkout even when the original transaction process reply was lost", async () => {
		const checkout: CheckoutFragment = { ...quote("online"), authorizeStatus: "FULL" };
		vi.mocked(transport.processTransaction).mockRejectedValue(new Error("offline"));
		expect(await reconcileStripeAttempt("checkout", "txn", async () => checkout)).toEqual({
			kind: "authorized",
			checkout,
		});
		expect(transport.initializeTransaction).not.toHaveBeenCalled();
	});

	it("keeps an uncertain payment blocked on a failed or incomplete status check", async () => {
		vi.mocked(transport.processTransaction).mockResolvedValue({ ok: false, error: "timeout" });
		for (const result of [
			null,
			quote("online"),
			{ ...quote("online"), authorizeStatus: "PARTIAL" as const },
		]) {
			expect(await reconcileStripeAttempt("checkout", "txn", async () => result, { wait: noWait })).toEqual({
				kind: "unknown",
			});
		}
		expect(transport.initializeTransaction).not.toHaveBeenCalled();
	});

	// Until 2026-12-18 an `*_FAILURE` here read as "the bank declined" and unlocked a new payment. The Saleor
	// Stripe app answers that way when it could not read the payment from Stripe, which says nothing about the
	// card. What does allow a new payment is the app reading the payment as not made (`*_ACTION_REQUIRED`).
	it("never restarts on a failure to read the payment", async () => {
		vi.mocked(transport.processTransaction).mockResolvedValue({
			ok: true,
			data: { transaction: { id: "txn" }, transactionEvent: { type: "AUTHORIZATION_FAILURE" } },
		});
		expect(
			await reconcileStripeAttempt("checkout", "txn", async () => quote("online"), { wait: noWait }),
		).toEqual({ kind: "unknown" });
	});

	it("requires a matching unfinished payment with no partial coverage to restart", async () => {
		vi.mocked(transport.processTransaction).mockResolvedValue({
			ok: true,
			data: { transaction: { id: "txn" }, transactionEvent: { type: "AUTHORIZATION_ACTION_REQUIRED" } },
		});
		const unpaid = quote("online");
		expect(await reconcileStripeAttempt("checkout", "txn", async () => unpaid, { wait: noWait })).toEqual({
			kind: "notPaid",
			checkout: unpaid,
		});
		expect(
			await reconcileStripeAttempt("checkout", "other", async () => quote("online"), { wait: noWait }),
		).toEqual({ kind: "unknown" });
		expect(
			await reconcileStripeAttempt(
				"checkout",
				"txn",
				async () => ({ ...quote("online"), chargeStatus: "PARTIAL" }),
				{ wait: noWait },
			),
		).toEqual({ kind: "unknown" });
	});
});
