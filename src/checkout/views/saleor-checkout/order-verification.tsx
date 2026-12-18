"use client";

import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Clock3, RefreshCw } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { CHANNEL_MAP, DEFAULT_MARKET, marketHref } from "@/lib/channel-map";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import { clearStripeReturnUrlParams } from "@/checkout/components/payment/stripe/clear-stripe-return-url";
import {
	clearPaymentCompleting,
	consumePaymentCompletionError,
} from "@/checkout/lib/payment/checkout-payment-completion";
import { clearStripeTransactionId } from "@/checkout/lib/payment/stripe-transaction-storage";
import {
	clearOrderVerification,
	needsOrderVerification,
	subscribeOrderVerification,
	verifiedCheckoutAction,
} from "@/checkout/lib/payment/order-verification";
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

/** Only a live read is allowed here. A missing checkout is not proof of an order. */
function VerifyOrder({ checkoutId }: { checkoutId: string }) {
	const t = useTranslations("checkout.payment");
	const footer = useTranslations("footer");
	const locale = useLocale();
	const { checkout, refreshCheckout, setCheckout } = useCheckoutData();
	const [state, setState] = useState<"idle" | "checking" | "unknown">("idle");
	const title = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		title.current?.focus();
	}, []);

	const check = async () => {
		setState("checking");
		try {
			const live = await refreshCheckout({ updateState: false });
			if (
				live &&
				verifiedCheckoutAction(checkoutId, live) !== "unknown" &&
				(!checkout || checkout.id === checkoutId)
			) {
				// Return to review or the existing authorized-payment recovery panel. Never
				// replay a redirect, authorize a payment or call checkoutComplete from a check.
				setCheckout(live);
				clearStripeReturnUrlParams();
				consumePaymentCompletionError();
				clearPaymentCompleting();
				clearStripeTransactionId();
				clearOrderVerification(checkoutId);
				return;
			}
		} catch {
			// A read failure leaves the guard in place, including across reloads.
		}
		setState("unknown");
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
						{state === "unknown" && (
							<p role="alert" className="border-brand border-l-2 pl-3 text-sm leading-relaxed">
								{t("verifyOrderUnknown")}
							</p>
						)}
						<Button
							type="button"
							disabled={state === "checking"}
							onClick={() => void check()}
							className="h-auto min-h-13 w-full rounded-sm text-base font-bold whitespace-normal"
						>
							<RefreshCw
								aria-hidden
								className={state === "checking" ? "animate-spin motion-reduce:animate-none" : ""}
							/>
							{t("verifyOrder")}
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
