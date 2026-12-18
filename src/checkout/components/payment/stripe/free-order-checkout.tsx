"use client";

import { useState, type FC } from "react";
import { runCheckoutSubmission } from "@/checkout/lib/payment/order-submit-gate";
import { useTranslations, useLocale } from "next-intl";
import { type CheckoutFragment } from "@/checkout/graphql";
import { Button } from "@/ui/components/ui/button";
import { OrderLegalNote } from "@/checkout/components/payment/order-legal-note";
import { LoadingSpinner } from "@/checkout/ui-kit/loading-spinner";
import { clearPaymentCompleting } from "@/checkout/lib/payment/checkout-payment-completion";
import { completeFreeOrderCheckout } from "@/checkout/lib/payment/complete-free-order-checkout";
import { rethrowNextInternalError } from "@/checkout/lib/rethrow-next-internal-error";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import { formatMoneyWithFallback } from "@/checkout/lib/utils/money";
import { type StripeBillingContext } from "./stripe-billing-context";
import { useCheckoutPaymentMessages } from "@/checkout/hooks/use-checkout-payment-messages";

type FreeOrderCheckoutProps = {
	checkout: CheckoutFragment;
	billing: StripeBillingContext;
	onError: (message: string, kind?: "notice") => void;
	onBillingErrors: (errors: Record<string, string>, focusField?: string) => void;
	onPaymentActivityChange?: (active: boolean) => void;
};

/** Completes a €0 checkout without mounting Stripe Elements. (MAKY: no trust signals.) */
export const FreeOrderCheckout: FC<FreeOrderCheckoutProps> = ({
	checkout,
	billing,
	onError,
	onBillingErrors,
	onPaymentActivityChange,
}) => {
	const t = useTranslations("checkout");
	const { refreshCheckout } = useCheckoutData();
	const paymentMessages = useCheckoutPaymentMessages();
	const [isLoading, setIsLoading] = useState(false);
	const locale = useLocale();
	const totalStr = formatMoneyWithFallback(checkout.totalPrice?.gross, locale);

	const handleComplete = async () => {
		onError("");
		setIsLoading(true);
		onPaymentActivityChange?.(true);
		let orderPlaced = false;

		try {
			const result = await completeFreeOrderCheckout({
				checkout,
				billingData: billing.billingData,
				sameAsBilling: billing.sameAsBilling,
				hasShippingAddress: billing.hasShippingAddress,
				shippingAddress: billing.shippingAddress,
				userAddresses: billing.userAddresses,
				authenticated: billing.authenticated,
				preserveBilling: billing.preserveBilling,
				refreshCheckout,
			});

			if (!result.ok) {
				if (result.kind === "billing") {
					onBillingErrors(result.errors, result.focusField);
				} else {
					onError(result.error);
				}
				return;
			}

			orderPlaced = true;
		} catch (error) {
			rethrowNextInternalError(error);
			console.error("Free order completion failed:", error);
			onError(paymentMessages.completeOrderFailed);
		} finally {
			if (!orderPlaced) {
				clearPaymentCompleting();
				setIsLoading(false);
				onPaymentActivityChange?.(false);
			}
		}
	};

	return (
		<div className="bg-background border-border space-y-4 rounded-sm border p-4 sm:p-5 @max-[18rem]/checkout:border-0 @max-[18rem]/checkout:px-0">
			<p className="text-muted-foreground text-sm">{paymentMessages.freeOrderBody(totalStr)}</p>
			<OrderLegalNote channelSlug={checkout.channel.slug} />
			<Button
				type="button"
				className="h-auto min-h-14 w-full rounded-sm px-3 text-base leading-snug font-bold text-balance whitespace-normal @max-[18rem]/checkout:px-1"
				disabled={isLoading}
				onClick={() =>
					void runCheckoutSubmission(checkout.id, handleComplete, () =>
						onError(paymentMessages.otherTab, "notice"),
					)
				}
			>
				{isLoading ? (
					<span className="flex items-center justify-center gap-2">
						<LoadingSpinner />
						{t("payment.submittingOrder")}
					</span>
				) : (
					t("placeOrder")
				)}
			</Button>
		</div>
	);
};
