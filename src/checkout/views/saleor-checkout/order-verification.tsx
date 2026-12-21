"use client";

import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Clock3, RefreshCw } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { CHANNEL_MAP, DEFAULT_MARKET, marketHref } from "@/lib/channel-map";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import { useCheckoutPaymentMessages } from "@/checkout/hooks/use-checkout-payment-messages";
import { getCheckoutTransport } from "@/checkout/lib/checkout-transport";
import type { ServerCheckout } from "@/checkout/lib/checkout-types";
import { navigateToOrderConfirmation } from "@/checkout/lib/navigate-to-order";
import { rethrowNextInternalError } from "@/checkout/lib/rethrow-next-internal-error";
import { clearStripeReturnUrlParams } from "@/checkout/components/payment/stripe/clear-stripe-return-url";
import { reconcileStripeAttempt } from "@/checkout/components/payment/stripe/reconcile-stripe-attempt";
import {
	clearPaymentCompleting,
	consumePaymentCompletionError,
	stashVerificationNotice,
} from "@/checkout/lib/payment/checkout-payment-completion";
import {
	clearStripeTransactionId,
	getStoredStripeTransactionId,
} from "@/checkout/lib/payment/stripe-transaction-storage";
import {
	checkOrderAfterInterruption,
	clearOrderVerification,
	endOrderVerificationOnLeave,
	needsOrderVerification,
	subscribeOrderVerification,
	verifiedCheckoutAction,
} from "@/checkout/lib/payment/order-verification";
import { withCheckoutTabLock } from "@/checkout/lib/payment/checkout-tab-lock";
import { CheckoutHeader } from "./checkout-header";

export function OrderVerification({
	checkoutId,
	children,
}: {
	checkoutId: string | null;
	children: ReactNode;
}) {
	const pending = useSyncExternalStore(
		subscribeOrderVerification,
		() => needsOrderVerification(checkoutId),
		() => false,
	);
	if (!checkoutId || !pending) return children;
	return <VerifyOrder key={checkoutId} checkoutId={checkoutId} />;
}

/**
 * The screen a customer meets when an order request or a card payment ended without an answer.
 *
 * A check only ever asks: it reads the checkout, asks the payment app about the one stored transaction, and looks
 * for the order of a checkout Saleor no longer has. It never authorizes a payment and never places an order.
 * What it may find:
 * - the order exists (the answer was lost after Saleor made it): on to its confirmation;
 * - the checkout is paid: back to the step, which offers to finish the order without a new payment;
 * - the checkout is there and nothing was paid or ordered: back to the step, which says so;
 * - neither a checkout nor an order: the page is loaded again and says the checkout no longer exists;
 * - anything else stays unknown, and the screen stays.
 */
function VerifyOrder({ checkoutId }: { checkoutId: string }) {
	const t = useTranslations("checkout.payment");
	const footer = useTranslations("footer");
	const locale = useLocale();
	const paymentMessages = useCheckoutPaymentMessages();
	const { checkout, setCheckout } = useCheckoutData();
	const [state, setState] = useState<"idle" | "checking" | "unknown" | "busy">("idle");
	const checking = useRef(false);
	const title = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		title.current?.focus();
	}, []);

	/** Back to the checkout with what Saleor holds now; `note` is said on the step that opens. */
	const release = (live: ServerCheckout, note?: string) => {
		setCheckout(live);
		clearStripeReturnUrlParams();
		consumePaymentCompletionError();
		if (note) stashVerificationNotice(checkoutId, note);
		clearPaymentCompleting();
		clearStripeTransactionId();
		clearOrderVerification(checkoutId);
	};

	const resolve = async (): Promise<boolean> => {
		const transport = getCheckoutTransport();
		const lookup = await checkOrderAfterInterruption(checkoutId, (id) => transport.findPlacedOrder(id));

		if (lookup.status === "placed") {
			endOrderVerificationOnLeave(checkoutId);
			clearStripeTransactionId();
			consumePaymentCompletionError();
			navigateToOrderConfirmation(lookup.orderId);
			return true;
		}
		if (lookup.status === "gone") {
			// Nothing is left to verify. The page loaded again says that the checkout no longer exists.
			endOrderVerificationOnLeave(checkoutId);
			clearStripeTransactionId();
			consumePaymentCompletionError();
			clearPaymentCompleting();
			clearStripeReturnUrlParams();
			window.location.reload();
			return true;
		}
		if (lookup.status !== "open" || (checkout && checkout.id !== checkoutId)) return false;

		// This tab may never have seen the attempt: the checkout remembers the last one, from any tab or device.
		const transactionId = getStoredStripeTransactionId(checkoutId) ?? lookup.checkout.cardAttempt ?? null;
		const action = verifiedCheckoutAction(checkoutId, lookup.checkout, Boolean(transactionId));
		if (action === "authorized") {
			release(lookup.checkout);
			return true;
		}
		if (action === "review") {
			// Still open after the follow-up read. Do not promise that a delayed request failed.
			release(lookup.checkout, t("verifyOrderNotPlaced"));
			return true;
		}

		// A card payment the checkout does not show: ask the payment app about that one transaction.
		if (!transactionId) return false;
		const outcome = await reconcileStripeAttempt(checkoutId, transactionId, async () => {
			const read = await transport.fetchCheckout(checkoutId);
			return read.ok ? read.checkout : null;
		});
		if (
			outcome.kind === "authorized" &&
			verifiedCheckoutAction(checkoutId, outcome.checkout) === "authorized"
		) {
			release(outcome.checkout);
			return true;
		}
		if (outcome.kind === "notPaid") {
			// On cash on delivery the customer asked for an order, not for a payment: the answer is about the order.
			const ordered = verifiedCheckoutAction(checkoutId, outcome.checkout) === "review";
			release(
				outcome.checkout,
				ordered ? t("verifyOrderNotPlaced") : paymentMessages.interruptedBeforeCharge,
			);
			return true;
		}
		return false;
	};

	const check = async () => {
		// The button stays focusable while a check runs (a disabled button would drop the focus to the page), so
		// a second press is ignored here.
		if (checking.current) return;
		checking.current = true;
		setState("checking");
		let resolved = false;
		let busy = false;
		try {
			await withCheckoutTabLock(
				checkoutId,
				async () => {
					resolved = await resolve();
				},
				() => {
					busy = true;
				},
			);
		} catch (error) {
			// A failed read leaves the guard in place, including across reloads.
			rethrowNextInternalError(error);
		}
		if (resolved) return;
		checking.current = false;
		setState(busy ? "busy" : "unknown");
	};

	return (
		<div className="bg-background min-h-screen wrap-anywhere">
			<CheckoutHeader locked />
			<main className="mx-auto max-w-xl px-4 py-8 sm:py-16">
				<section className="border-border bg-card overflow-hidden rounded-lg border">
					<div className="relative px-5 pt-6 sm:px-8 sm:pt-8">
						<div aria-hidden className="art-mountains bg-brand/60 absolute right-0 bottom-0 h-16 w-2/3" />
						<Clock3 aria-hidden className="text-brand size-9" />
					</div>
					<div className="space-y-4 p-5 sm:p-8">
						<h1
							tabIndex={-1}
							ref={title}
							className="text-2xl leading-tight font-extrabold tracking-tight outline-none sm:text-3xl"
						>
							{t("orderUnconfirmed")}
						</h1>
						<p className="text-muted-foreground leading-relaxed">{t("verifyOrderBody")}</p>
						{(state === "unknown" || state === "busy") && (
							<p role="alert" className="border-brand border-l-2 pl-3 text-sm leading-relaxed">
								{state === "busy" ? paymentMessages.otherTab : t("verifyOrderUnknown")}
							</p>
						)}
						<Button
							type="button"
							aria-disabled={state === "checking"}
							aria-busy={state === "checking"}
							onClick={() => void check()}
							className="h-auto min-h-13 w-full rounded-sm text-base font-bold whitespace-normal aria-disabled:opacity-50"
						>
							<RefreshCw
								aria-hidden
								className={state === "checking" ? "animate-spin motion-reduce:animate-none" : ""}
							/>
							{state === "checking" ? t("verifyOrderChecking") : t("verifyOrder")}
						</Button>
						<a
							className="text-text-link inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
							href={marketHref(
								checkout?.channel.slug ??
									Object.values(CHANNEL_MAP).find((market) => market.locale === locale)?.saleorSlug ??
									DEFAULT_MARKET,
								"/kontakt",
							)}
						>
							{footer("contactUs")}
						</a>
					</div>
				</section>
			</main>
		</div>
	);
}
