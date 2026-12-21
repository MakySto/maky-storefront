import { type ReadonlyURLSearchParams } from "next/navigation";
import { type Stripe, type StripeElements } from "@stripe/stripe-js";
import { type CheckoutFragment } from "@/checkout/graphql";
import { getCheckoutTransport } from "@/checkout/lib/checkout-transport";
import {
	getCheckoutPayAmount,
	getCheckoutPayCurrency,
	hasMaterialCheckoutTotalChange,
	buildCheckoutPriceChangeNotice,
	type CheckoutPriceChangeNotice,
} from "@/checkout/lib/payment/checkout-pay-amount";
import {
	beginCheckoutPaymentFlow,
	clearPaymentCompleting,
	isCheckoutPaymentFlowStale,
	markPaymentCompleting,
} from "@/checkout/lib/payment/checkout-payment-completion";
import { getCheckoutPaymentCoverage } from "@/checkout/lib/payment/checkout-payment-status";
import { needsOrderVerification, requireOrderVerification } from "@/checkout/lib/payment/order-verification";
import { isUncertainConfirmation, reconcileStripeAttempt } from "./reconcile-stripe-attempt";
import { samePaymentTerms, paymentTerms } from "@/checkout/lib/payment/payment-quote";
import { finalizeCheckoutOrder } from "@/checkout/lib/payment/finalize-checkout-order";
import { formatStripePayError } from "@/checkout/lib/payment/format-stripe-pay-error";
import {
	getStripeClientSecret,
	getStripeTransactionError,
	resolveStripePaymentMethodForInitialize,
	STRIPE_GATEWAY_ID,
	type StripeInitializePaymentMethodContext,
} from "@/checkout/lib/payment/providers/stripe";
import { updateCheckoutBilling } from "@/checkout/lib/payment/update-billing";
import { rethrowNextInternalError } from "@/checkout/lib/rethrow-next-internal-error";
import { buildStripeReturnUrl } from "./build-stripe-return-url";
import { type StripeBillingContext } from "./stripe-billing-context";
import {
	clearStripeTransactionId,
	storeStripeTransactionId,
} from "@/checkout/lib/payment/stripe-transaction-storage";
import type { CheckoutPaymentMessages } from "@/checkout/hooks/use-checkout-payment-messages";

export type StripeCheckoutPayResult =
	| { ok: true }
	| {
			ok: false;
			kind: "error";
			message: string;
			/**
			 * The checkout that holds a payment: Saleor refused the order after it, or the payment came from an earlier
			 * attempt (another tab, browser or device). The caller ADOPTS it (`setCheckout`), so the step shows the paid
			 * state with its "finish the order" panel and never a card form over a payment that was already made.
			 */
			checkout?: CheckoutFragment;
	  }
	| { ok: false; kind: "billing"; errors: Record<string, string>; focusField?: string }
	| {
			ok: false;
			kind: "price_change";
			notice: CheckoutPriceChangeNotice;
			/**
			 * The live quote the notice is about. The caller ADOPTS it (`setCheckout`), so the summary and the Stripe
			 * Elements amount show the new total and the next click confirms it — a notice over the old snapshot would
			 * repeat itself on every click.
			 */
			checkout: CheckoutFragment | null;
	  }
	/** The preflight refused to start a payment: a payment already in progress, or an unconfirmed final state. */
	| { ok: false; kind: "blocked"; code: "CHECKOUT_LOCKED" | "FINAL_STATE_UNCONFIRMED"; message: string };

/**
 * A wallet failure is a claim about the payment, not about the order.
 * A checkout with full coverage (possibly pending), or one still under verification,
 * must never ask Apple Pay or Google Pay to present another payment.
 */
export function shouldReportWalletFailure(checkoutId: string, result: StripeCheckoutPayResult): boolean {
	return !result.ok && !(result.kind === "error" && result.checkout) && !needsOrderVerification(checkoutId);
}

/** A checkout that already holds a payment, or a part of it, takes no other one: the step shows what it holds. */
function heldPayment(
	checkout: CheckoutFragment | null | undefined,
	messages: CheckoutPaymentMessages,
): StripeCheckoutPayResult | null {
	// A total that fell to zero reads as covered too, without any payment.
	if (!checkout || !getCheckoutPayAmount(checkout)) return null;
	const coverage = getCheckoutPaymentCoverage(checkout);
	if (coverage === "none") return null;
	// The payment may still be settling, so nothing here claims that it went through.
	const message = coverage === "covered" ? messages.authorizedBody : messages.partialCoverage;
	return { ok: false, kind: "error", message, checkout };
}

type ExecuteStripeCheckoutPaymentParams = {
	stripe: Stripe;
	elements: StripeElements;
	checkout: CheckoutFragment;
	billing: StripeBillingContext;
	/** Live URL params (`useLiveCheckoutSearchParams`) — includes shallow `?step=` writes. */
	searchParams: URLSearchParams | ReadonlyURLSearchParams;
	refreshCheckout: (options?: { updateState?: boolean }) => Promise<CheckoutFragment | null>;
	paymentMethodContext: StripeInitializePaymentMethodContext;
	messages: CheckoutPaymentMessages;
};

function stripeElementMountError(
	surface: StripeInitializePaymentMethodContext["surface"],
	messages: CheckoutPaymentMessages,
): string {
	return surface === "expressCheckout" ? messages.expressReset : messages.formReset;
}

let payInFlight: Promise<StripeCheckoutPayResult> | null = null;

/**
 * Single-flight wrapper: a double click or double wallet tap must not run
 * `transactionInitialize` + `confirmPayment` twice (duplicate Saleor transactions
 * are the classic path to CHECKOUT_NOT_FULLY_PAID). Followers join the in-flight
 * attempt and receive its result.
 */
export async function executeStripeCheckoutPayment(
	params: ExecuteStripeCheckoutPaymentParams,
): Promise<StripeCheckoutPayResult> {
	if (payInFlight) {
		return payInFlight;
	}

	const run = runStripeCheckoutPayment(params);
	payInFlight = run;

	try {
		return await run;
	} finally {
		if (payInFlight === run) {
			payInFlight = null;
		}
	}
}

async function runStripeCheckoutPayment({
	stripe,
	elements,
	checkout,
	billing,
	searchParams,
	refreshCheckout,
	paymentMethodContext,
	messages,
}: ExecuteStripeCheckoutPaymentParams): Promise<StripeCheckoutPayResult> {
	let confirming = false;
	const paymentFlowGeneration = beginCheckoutPaymentFlow();
	const verify = (): StripeCheckoutPayResult => {
		requireOrderVerification(checkout.id);
		clearPaymentCompleting();
		return { ok: false, kind: "error", message: messages.orderUnconfirmed };
	};
	if (needsOrderVerification(checkout.id)) return verify();

	try {
		const billingResult = await updateCheckoutBilling({
			checkoutId: checkout.id,
			sameAsBilling: billing.sameAsBilling,
			hasShippingAddress: billing.hasShippingAddress,
			billingData: billing.billingData,
			shippingAddress: billing.shippingAddress,
			userAddresses: billing.userAddresses,
			authenticated: billing.authenticated,
			preserveBilling: billing.preserveBilling,
		});

		if (!billingResult.ok) {
			if (billingResult.code === "CHECKOUT_LOCKED") {
				return {
					ok: false,
					kind: "blocked",
					code: "CHECKOUT_LOCKED",
					message: billingResult.errors.billing ?? messages.checkoutLocked,
				};
			}
			if (billingResult.code === "B2B_CONTEXT_CHANGED") {
				const quote = await refreshCheckout({ updateState: false });
				const shown = getCheckoutPayAmount(checkout);
				const now = quote ? getCheckoutPayAmount(quote) : null;
				const currency = (quote && getCheckoutPayCurrency(quote)) || getCheckoutPayCurrency(checkout) || "";
				return {
					ok: false,
					kind: "price_change",
					notice: buildCheckoutPriceChangeNotice(shown ?? now ?? 0, now ?? shown ?? 0, currency, "b2b"),
					checkout: quote,
				};
			}
			return {
				ok: false,
				kind: "billing",
				errors: billingResult.errors,
				focusField: billingResult.focusField,
			};
		}

		const liveCheckout = await refreshCheckout({ updateState: false });
		if (!liveCheckout) {
			return { ok: false, kind: "error", message: messages.totalsRefreshFailed };
		}

		const displayedAmount = getCheckoutPayAmount(checkout);
		const payAmount = getCheckoutPayAmount(liveCheckout);
		if (payAmount === null) {
			return {
				ok: false,
				kind: "error",
				message: messages.totalUnavailable,
			};
		}

		const currency = getCheckoutPayCurrency(liveCheckout);
		if (!currency) {
			return {
				ok: false,
				kind: "error",
				message: messages.currencyUnavailable,
			};
		}

		const held = heldPayment(liveCheckout, messages);
		if (held) return held;

		if (
			!samePaymentTerms(checkout, liveCheckout) ||
			displayedAmount === null ||
			!liveCheckout.availablePaymentGateways?.some((gateway) => gateway.id === STRIPE_GATEWAY_ID)
		) {
			await refreshCheckout();
			return { ok: false, kind: "error", message: messages.orderUpdated };
		}

		if (hasMaterialCheckoutTotalChange(displayedAmount, payAmount, 0.005)) {
			return {
				ok: false,
				kind: "price_change",
				notice: buildCheckoutPriceChangeNotice(displayedAmount, payAmount, currency),
				checkout: liveCheckout,
			};
		}

		let methodContext = paymentMethodContext;

		if (paymentMethodContext.surface === "paymentElement") {
			const submitResult = await elements.submit();
			if (submitResult.error) {
				return {
					ok: false,
					kind: "error",
					message: submitResult.error.message || messages.validationFailed,
				};
			}

			methodContext = {
				surface: "paymentElement",
				changeType: paymentMethodContext.changeType,
				submitType: "selectedPaymentMethod" in submitResult ? submitResult.selectedPaymentMethod : null,
			};
		}

		const resolvedPaymentMethod = resolveStripePaymentMethodForInitialize(methodContext);

		if (!resolvedPaymentMethod) {
			return {
				ok: false,
				kind: "error",
				message: messages.methodRequired,
			};
		}

		// Browser Back / abandoned wallet sheet bumps the flow generation — stop before
		// creating a Saleor transaction the shopper no longer expects.
		if (isCheckoutPaymentFlowStale(paymentFlowGeneration)) {
			return { ok: false, kind: "error", message: messages.interruptedBeforeCharge };
		}

		const initResult = await getCheckoutTransport().initializeTransaction(
			{
				checkoutId: liveCheckout.id,
				amount: payAmount,
				paymentGateway: {
					id: STRIPE_GATEWAY_ID,
					data: {
						paymentIntent: {
							paymentMethod: resolvedPaymentMethod,
						},
					},
				},
			},
			paymentTerms(checkout),
		);

		if (!initResult.ok) {
			// The checkout remembers an earlier card payment (another tab, browser or device) nobody can account for yet.
			if (initResult.unconfirmed) return verify();
			const heldByEarlier = heldPayment(initResult.checkout, messages);
			if (heldByEarlier) return heldByEarlier;
			// The server preflight speaks in codes (zadanie 02, §4): a new quote is shown and confirmed again; a lock or
			// an unconfirmed state starts nothing. Nothing here compares a translated string.
			if (initResult.code === "TOTAL_CHANGED" || initResult.code === "B2B_CONTEXT_CHANGED") {
				const quote = initResult.checkout ?? (await refreshCheckout({ updateState: false }));
				const newAmount = quote ? getCheckoutPayAmount(quote) : null;
				return {
					ok: false,
					kind: "price_change",
					notice: buildCheckoutPriceChangeNotice(
						displayedAmount ?? payAmount,
						newAmount ?? payAmount,
						(quote && getCheckoutPayCurrency(quote)) || currency,
						initResult.code === "B2B_CONTEXT_CHANGED" ? "b2b" : "total",
					),
					checkout: quote,
				};
			}
			if (initResult.code === "CHECKOUT_LOCKED" || initResult.code === "FINAL_STATE_UNCONFIRMED") {
				if (initResult.code === "FINAL_STATE_UNCONFIRMED" && initResult.checkout) await refreshCheckout();
				return { ok: false, kind: "blocked", code: initResult.code, message: initResult.error };
			}
			return { ok: false, kind: "error", message: initResult.error };
		}

		const transactionError = getStripeTransactionError(initResult.data);
		if (transactionError) {
			return { ok: false, kind: "error", message: transactionError };
		}

		const clientSecret = getStripeClientSecret(initResult.data.data);
		const transactionId = initResult.data.transaction?.id;

		if (!clientSecret || !transactionId) {
			return { ok: false, kind: "error", message: messages.detailsUnavailable };
		}

		const returnUrl = buildStripeReturnUrl(searchParams, transactionId);

		const stripeElementMounted =
			paymentMethodContext.surface === "expressCheckout"
				? elements.getElement("expressCheckout")
				: elements.getElement("payment");

		if (!stripeElementMounted) {
			return {
				ok: false,
				kind: "error",
				message: stripeElementMountError(paymentMethodContext.surface, messages),
			};
		}

		// Last abort point before money moves — confirmPayment authorizes the charge.
		if (isCheckoutPaymentFlowStale(paymentFlowGeneration)) {
			return { ok: false, kind: "error", message: messages.interruptedBeforeCharge };
		}

		const billingAddress = liveCheckout.billingAddress;

		storeStripeTransactionId(transactionId, liveCheckout.id);
		confirming = true;
		const { error: confirmError } = await stripe.confirmPayment({
			elements,
			clientSecret,
			confirmParams: {
				return_url: returnUrl,
				payment_method_data: {
					billing_details: {
						name: `${billingAddress?.firstName ?? ""} ${billingAddress?.lastName ?? ""}`.trim(),
						email: liveCheckout.email || "",
						phone: billingAddress?.phone || "",
						address: {
							city: billingAddress?.city || "",
							country: billingAddress?.country?.code || "",
							line1: billingAddress?.streetAddress1 || "",
							line2: billingAddress?.streetAddress2 || "",
							postal_code: billingAddress?.postalCode || "",
							state: billingAddress?.countryArea || "",
						},
					},
				},
			},
			redirect: "if_required",
		});

		if (confirmError) {
			if (isUncertainConfirmation(confirmError)) return verify();
			clearStripeTransactionId();
			return { ok: false, kind: "error", message: formatStripePayError(confirmError, messages) };
		}

		// Once confirmation started, an interrupted request must never lead to a second charge.
		// Let the existing transaction settle and require a verified checkout before finalizing.
		if (!isCheckoutPaymentFlowStale(paymentFlowGeneration)) markPaymentCompleting(liveCheckout.id);
		const outcome = await reconcileStripeAttempt(liveCheckout.id, transactionId, () =>
			refreshCheckout({ updateState: false }),
		);
		// Stripe.js has just confirmed this payment. If the checkout does not show it yet, or the payment app reads it
		// otherwise, nothing is decided here: the transaction id stays stored and the verification screen asks about
		// it again, where a payment that was not made is released and one that was is finished.
		if (outcome.kind !== "authorized") return verify();
		clearStripeTransactionId();
		if (isCheckoutPaymentFlowStale(paymentFlowGeneration)) return verify();
		const completeResult = await finalizeCheckoutOrder(liveCheckout.id, liveCheckout.channel.slug);
		if (completeResult.ok) return { ok: true };
		// No answer about the order: it may exist, so the customer verifies first.
		if (completeResult.unconfirmed) return verify();
		// Saleor refused the order and said why. The payment stays on the checkout: the step shows the reason
		// (`finalizeCheckoutOrder` stashed it for the step that mounts again) next to "finish the order".
		return { ok: false, kind: "error", message: completeResult.error, checkout: outcome.checkout };
	} catch (error) {
		rethrowNextInternalError(error);
		if (confirming) return verify();
		clearPaymentCompleting();
		return { ok: false, kind: "error", message: formatStripePayError(error, messages) };
	}
}
