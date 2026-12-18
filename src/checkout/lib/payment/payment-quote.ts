import { type CheckoutFragment } from "@/checkout/graphql";
import { codOffer } from "@/checkout/lib/cod";
import { getCheckoutPayAmount, getCheckoutPayCurrency } from "./checkout-pay-amount";
import { getCheckoutPaymentCoverage } from "./checkout-payment-status";

/** Extra terms of the offer sent to the server action. They never enter GraphQL variables. */
export type PaymentTerms = { currency: string | null; deliveryMethodId: string | null };

export function paymentTerms(checkout: CheckoutFragment): PaymentTerms {
	return {
		currency: getCheckoutPayCurrency(checkout),
		deliveryMethodId: checkout.deliveryMethod?.id ?? null,
	};
}

export function matchesPaymentTerms(terms: PaymentTerms, checkout: CheckoutFragment): boolean {
	return (
		Boolean(terms.currency) &&
		terms.currency === getCheckoutPayCurrency(checkout) &&
		terms.deliveryMethodId === (checkout.deliveryMethod?.id ?? null) &&
		(!checkout.isShippingRequired || Boolean(terms.deliveryMethodId))
	);
}

export type PaymentChoiceState = "ready" | "saving" | "unverified";

/** A successful mutation alone is not a quote. Only use the re-read of this checkout. */
export function hasPaymentQuote(
	shown: CheckoutFragment,
	live: CheckoutFragment | null,
): live is CheckoutFragment {
	if (!live || live.id !== shown.id || live.channel.slug !== shown.channel.slug) return false;
	const amount = getCheckoutPayAmount(live);
	return (
		amount !== null &&
		Number.isFinite(amount) &&
		amount >= 0 &&
		Boolean(getCheckoutPayCurrency(live)) &&
		(!live.isShippingRequired || Boolean(live.deliveryMethod?.id))
	);
}

/**
 * Compare what the customer agreed to before authorizing. Cash on delivery is a different delivery
 * method even where it has no fee. A fresh authorization also supersedes any open payment form.
 * Callers handle an amount change separately so they can present both prices in the same currency.
 */
export function samePaymentTerms(shown: CheckoutFragment, live: CheckoutFragment): boolean {
	return (
		hasPaymentQuote(shown, shown) &&
		hasPaymentQuote(shown, live) &&
		matchesPaymentTerms(paymentTerms(shown), live) &&
		Boolean(codOffer(shown)?.selected) === Boolean(codOffer(live)?.selected) &&
		(getCheckoutPayAmount(live) === 0 ||
			(getCheckoutPaymentCoverage(shown) === "none" && getCheckoutPaymentCoverage(live) === "none"))
	);
}
