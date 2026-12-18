"use client";

import { useCallback, useRef, useState, type FC } from "react";
import { ExpressCheckoutElement, useElements, useStripe } from "@stripe/react-stripe-js";
import {
	type StripeExpressCheckoutElementConfirmEvent,
	type StripeExpressCheckoutElementOptions,
} from "@stripe/stripe-js";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type CheckoutFragment } from "@/checkout/graphql";
import { type CheckoutPriceChangeNotice } from "@/checkout/lib/payment/checkout-pay-amount";
import { orderSubmitGate, runCheckoutSubmission } from "@/checkout/lib/payment/order-submit-gate";
import { clearPaymentCompleting } from "@/checkout/lib/payment/checkout-payment-completion";
import { useLiveCheckoutSearchParams } from "@/checkout/lib/checkout-search-params";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import { executeStripeCheckoutPayment, shouldReportWalletFailure } from "./execute-stripe-checkout-payment";
import { type StripeBillingContext } from "./stripe-billing-context";
import { useCheckoutPaymentMessages } from "@/checkout/hooks/use-checkout-payment-messages";
import { usePaymentLockReporter } from "@/checkout/components/b2b/payment-lock-context";

const expressCheckoutOptions: StripeExpressCheckoutElementOptions = {
	buttonType: {
		applePay: "buy",
		googlePay: "buy",
	},
	layout: {
		maxColumns: 2,
		maxRows: 1,
	},
	emailRequired: false,
	phoneNumberRequired: false,
	billingAddressRequired: false,
	shippingAddressRequired: false,
};

type StripeExpressCheckoutProps = {
	checkout: CheckoutFragment;
	billing: StripeBillingContext;
	onError: (message: string, kind?: "notice") => void;
	onBillingErrors: (errors: Record<string, string>, focusField?: string) => void;
	onPriceChangeNotice: (notice: CheckoutPriceChangeNotice) => void;
	onPaymentActivityChange?: (active: boolean) => void;
};

export const StripeExpressCheckout: FC<StripeExpressCheckoutProps> = ({
	checkout,
	billing,
	onError,
	onBillingErrors,
	onPriceChangeNotice,
	onPaymentActivityChange,
}) => {
	const t = useTranslations("checkout.payment");
	const stripe = useStripe();
	const elements = useElements();
	const searchParams = useSearchParams();
	const liveSearchParams = useLiveCheckoutSearchParams(searchParams);
	const { refreshCheckout, setCheckout } = useCheckoutData();
	const paymentMessages = useCheckoutPaymentMessages();
	const reportPaymentLock = usePaymentLockReporter();
	const [hasWallets, setHasWallets] = useState<boolean | null>(null);
	const openedAt = useRef<number | null>(null);

	const handleConfirm = useCallback(
		async (event: StripeExpressCheckoutElementConfirmEvent) => {
			onError("");
			onPaymentActivityChange?.(true);

			if (!stripe || !elements) {
				event.paymentFailed({ message: paymentMessages.unavailable });
				onPaymentActivityChange?.(false);
				return;
			}

			const result = await executeStripeCheckoutPayment({
				stripe,
				elements,
				checkout,
				billing,
				searchParams: liveSearchParams,
				refreshCheckout,
				paymentMethodContext: {
					surface: "expressCheckout",
					expressPaymentType: event.expressPaymentType,
				},
				messages: paymentMessages,
			});

			if (!result.ok) {
				clearPaymentCompleting();
				onPaymentActivityChange?.(false);

				if (result.kind === "billing") {
					onBillingErrors(result.errors, result.focusField);
					event.paymentFailed({ reason: "invalid_billing_address" });
					return;
				}

				if (result.kind === "price_change") {
					// Close the sheet on the old amount first; the adopted quote renews the Elements amount, and the
					// customer opens the sheet again on the new one.
					event.paymentFailed({ message: paymentMessages.totalChanged });
					if (result.checkout) setCheckout(result.checkout);
					else await refreshCheckout();
					onPriceChangeNotice(result.notice);
					return;
				}

				if (result.kind === "blocked" && result.code === "CHECKOUT_LOCKED" && reportPaymentLock) {
					// A payment already in progress: the sheet closes, the step offers the way out.
					reportPaymentLock();
				} else {
					// A payment that went through and an order Saleor then refused: show the paid checkout, not a wallet button.
					if (result.kind === "error" && result.checkout) setCheckout(result.checkout);
					onError(result.message);
				}
				if (shouldReportWalletFailure(checkout.id, result)) event.paymentFailed({ message: result.message });
				return;
			}
		},
		[
			billing,
			checkout,
			elements,
			onBillingErrors,
			onError,
			onPaymentActivityChange,
			onPriceChangeNotice,
			paymentMessages,
			refreshCheckout,
			reportPaymentLock,
			setCheckout,
			liveSearchParams,
			stripe,
		],
	);

	if (hasWallets === false) {
		return null;
	}

	return (
		<div className="space-y-4">
			<ExpressCheckoutElement
				options={expressCheckoutOptions}
				onClick={(event) => {
					if (orderSubmitGate.running) {
						event.reject();
						return;
					}
					openedAt.current = orderSubmitGate.revision;
					event.resolve();
				}}
				onCancel={() => {
					openedAt.current = null;
				}}
				onConfirm={(event) => {
					// A wallet can deliver a confirmation after the form was disabled. Close
					// that sheet without affecting the active choice or the other submission.
					const revision = openedAt.current;
					openedAt.current = null;
					if (orderSubmitGate.running || revision !== orderSubmitGate.revision) {
						event.paymentFailed({ message: paymentMessages.unavailable });
						return;
					}
					void runCheckoutSubmission(
						checkout.id,
						() => handleConfirm(event),
						() => {
							onError(paymentMessages.otherTab, "notice");
							event.paymentFailed({ message: paymentMessages.otherTab });
						},
					);
				}}
				onAvailablePaymentMethodsChange={({ paymentMethods }) => {
					const available = Boolean(
						paymentMethods?.applePay?.available ||
							paymentMethods?.googlePay?.available ||
							paymentMethods?.link?.available,
					);
					setHasWallets(available);
				}}
			/>

			{hasWallets ? (
				<div className="relative">
					<div className="absolute inset-0 flex items-center">
						<span className="border-border w-full border-t" />
					</div>
					<div className="relative flex justify-center text-xs uppercase">
						<span className="bg-card text-muted-foreground px-4 font-medium">{t("orPayWithCard")}</span>
					</div>
				</div>
			) : null}
		</div>
	);
};
