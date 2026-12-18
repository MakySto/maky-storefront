"use client";

import { useRef, useState, type FC } from "react";
import { PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { type StripePaymentElementOptions } from "@stripe/stripe-js";
import { useSearchParams } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { formatMoneyWithFallback } from "@/checkout/lib/utils/money";
import { type CheckoutFragment } from "@/checkout/graphql";
import { LoadingSpinner } from "@/checkout/ui-kit/loading-spinner";
import { Button } from "@/ui/components/ui/button";
import { buildCheckoutPriceChangeNotice } from "@/checkout/lib/payment/checkout-pay-amount";
import { runCheckoutSubmission } from "@/checkout/lib/payment/order-submit-gate";
import { clearPaymentCompleting } from "@/checkout/lib/payment/checkout-payment-completion";
import { useLiveCheckoutSearchParams } from "@/checkout/lib/checkout-search-params";
import { isStripeExpressCheckoutEnabled } from "@/checkout/lib/payment/providers/stripe";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import { cn } from "@/lib/utils";
import { executeStripeCheckoutPayment } from "./execute-stripe-checkout-payment";
import { StripeExpressCheckout } from "./stripe-express-checkout";
import { StripePaymentProcessingOverlay } from "./stripe-payment-processing-overlay";
import { type StripeBillingContext } from "./stripe-billing-context";
import { useCheckoutPaymentMessages } from "@/checkout/hooks/use-checkout-payment-messages";
import { usePaymentLockReporter } from "@/checkout/components/b2b/payment-lock-context";
import { OrderLegalNote } from "@/checkout/components/payment/order-legal-note";

export type { StripeBillingContext } from "./stripe-billing-context";

const paymentElementOptions: StripePaymentElementOptions = {
	layout: "tabs",
};

type StripePaymentFormProps = {
	checkout: CheckoutFragment;
	billing: StripeBillingContext;
	onError: (message: string, kind?: "notice") => void;
	onBillingErrors: (errors: Record<string, string>, focusField?: string) => void;
	onPriceChangeNotice: (notice: ReturnType<typeof buildCheckoutPriceChangeNotice>) => void;
	onPaymentActivityChange?: (active: boolean) => void;
	isPaymentOverlayVisible?: boolean;
};

// MAKY adaptations (B.8): no PaymentTrustSignals (D4). The Pay button carries the
// statutory order wording (`checkout.placeOrder`).
export const StripePaymentForm: FC<StripePaymentFormProps> = ({
	checkout,
	billing,
	onError,
	onBillingErrors,
	onPriceChangeNotice,
	onPaymentActivityChange,
	isPaymentOverlayVisible = false,
}) => {
	const t = useTranslations("checkout");
	const locale = useLocale();
	const stripe = useStripe();
	const elements = useElements();
	const searchParams = useSearchParams();
	const liveSearchParams = useLiveCheckoutSearchParams(searchParams);
	const { refreshCheckout, setCheckout } = useCheckoutData();
	const paymentMessages = useCheckoutPaymentMessages();
	const reportPaymentLock = usePaymentLockReporter();
	const [isLoading, setIsLoading] = useState(false);
	const paymentElementChangeTypeRef = useRef<string | null>(null);
	const showExpressCheckout = isStripeExpressCheckoutEnabled();

	const handlePay = async () => {
		onError("");

		if (!stripe || !elements) {
			onError(paymentMessages.unavailable);
			return;
		}

		setIsLoading(true);
		onPaymentActivityChange?.(true);
		let orderPlaced = false;

		try {
			const result = await executeStripeCheckoutPayment({
				stripe,
				elements,
				checkout,
				billing,
				searchParams: liveSearchParams,
				refreshCheckout,
				paymentMethodContext: {
					surface: "paymentElement",
					changeType: paymentElementChangeTypeRef.current,
				},
				messages: paymentMessages,
			});

			if (!result.ok) {
				if (result.kind === "billing") {
					onBillingErrors(result.errors, result.focusField);
				} else if (result.kind === "price_change") {
					// Adopt the new quote: the summary and the Elements amount follow it, the next click confirms it.
					if (result.checkout) setCheckout(result.checkout);
					else await refreshCheckout();
					onPriceChangeNotice(result.notice);
				} else if (result.kind === "blocked" && result.code === "CHECKOUT_LOCKED" && reportPaymentLock) {
					// A payment already in progress: the step offers the way out (end it, then pay again).
					reportPaymentLock();
				} else {
					// A payment that went through and an order Saleor then refused: show the paid checkout, not a card form.
					if (result.kind === "error" && result.checkout) setCheckout(result.checkout);
					onError(result.message);
				}
			} else {
				orderPlaced = true;
			}
		} finally {
			if (!orderPlaced) {
				clearPaymentCompleting();
				setIsLoading(false);
				onPaymentActivityChange?.(false);
			}
		}
	};

	const showProcessingOverlay = isPaymentOverlayVisible || isLoading;
	const processingTitle = isLoading ? t("payment.processingPayment") : paymentMessages.confirmingPayment;

	return (
		<div
			className={cn(
				"relative",
				showProcessingOverlay && "border-border bg-card overflow-hidden rounded-lg border shadow-sm",
			)}
		>
			<div
				className={cn("space-y-6", showProcessingOverlay && "invisible")}
				aria-hidden={showProcessingOverlay}
			>
				{showExpressCheckout ? (
					<StripeExpressCheckout
						checkout={checkout}
						billing={billing}
						onError={onError}
						onBillingErrors={onBillingErrors}
						onPriceChangeNotice={onPriceChangeNotice}
						onPaymentActivityChange={onPaymentActivityChange}
					/>
				) : null}

				<PaymentElement
					options={paymentElementOptions}
					onChange={(event) => {
						paymentElementChangeTypeRef.current = event.value.type ?? null;
					}}
				/>
				<div className="border-border mt-4 flex flex-wrap items-baseline justify-between gap-x-2 border-t pt-4 font-bold">
					{t("summary.total")}
					<span className="text-2xl font-extrabold tracking-tight tabular-nums">
						{formatMoneyWithFallback(checkout.totalPrice?.gross, locale)}
					</span>
				</div>
				<OrderLegalNote channelSlug={checkout.channel.slug} />
				<Button
					type="button"
					className="h-auto min-h-14 w-full rounded-sm px-3 text-base leading-snug font-bold text-balance whitespace-normal @max-[18rem]/checkout:px-1"
					disabled={isLoading || !stripe || !elements}
					onClick={() =>
						void runCheckoutSubmission(checkout.id, handlePay, () =>
							onError(paymentMessages.otherTab, "notice"),
						)
					}
				>
					{isLoading ? (
						<span className="flex items-center justify-center gap-2">
							<LoadingSpinner />
							{t("payment.processingPayment")}
						</span>
					) : (
						t("placeOrder")
					)}
				</Button>
			</div>

			{showProcessingOverlay ? (
				<StripePaymentProcessingOverlay
					title={processingTitle}
					description={paymentMessages.securingWithStripe}
				/>
			) : null}
		</div>
	);
};
