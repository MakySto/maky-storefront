"use client";

import { useState, type FC } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ShieldCheck } from "lucide-react";
import { type CheckoutFragment } from "@/checkout/graphql";
import { useLiveCheckoutSearchParams } from "@/checkout/lib/checkout-search-params";
import { runCheckoutSubmission } from "@/checkout/lib/payment/order-submit-gate";
import { isCheckoutReadyToComplete } from "@/checkout/lib/payment/checkout-payment-status";
import {
	isCheckoutPaymentActive,
	markPaymentCompleting,
} from "@/checkout/lib/payment/checkout-payment-completion";
import { finalizeCheckoutOrder } from "@/checkout/lib/payment/finalize-checkout-order";
import { rethrowNextInternalError } from "@/checkout/lib/rethrow-next-internal-error";
import { useCheckoutPaymentMessages } from "@/checkout/hooks/use-checkout-payment-messages";
import { LoadingSpinner } from "@/checkout/ui-kit/loading-spinner";
import { Button } from "@/ui/components/ui/button";

type AuthorizedPaymentRecoveryProps = {
	checkout: CheckoutFragment;
	onError: (message: string, kind?: "notice") => void;
};

/** Fallback when authorizeStatus is FULL but checkoutComplete did not run. */
export const AuthorizedPaymentRecovery: FC<AuthorizedPaymentRecoveryProps> = ({ checkout, onError }) => {
	const t = useTranslations("checkout.payment");
	const searchParams = useLiveCheckoutSearchParams(useSearchParams());
	const paymentMessages = useCheckoutPaymentMessages();
	const [isCompleting, setIsCompleting] = useState(false);

	if (isCheckoutPaymentActive(searchParams)) {
		return null;
	}

	if (!isCheckoutReadyToComplete(checkout)) {
		return null;
	}

	const handleComplete = async () => {
		onError("");
		setIsCompleting(true);
		markPaymentCompleting(checkout.id);

		try {
			const result = await finalizeCheckoutOrder(checkout.id, checkout.channel.slug);
			if (!result.ok) {
				onError(result.error);
				setIsCompleting(false);
			}
		} catch (error) {
			rethrowNextInternalError(error);
			console.error("Failed to complete authorized checkout:", error);
			onError(paymentMessages.placeOrderFailed);
			setIsCompleting(false);
		}
	};

	return (
		<div className="bg-card border-border flex items-start gap-3 rounded-sm border p-4">
			<ShieldCheck aria-hidden className="text-primary mt-0.5 h-5 w-5 shrink-0" />
			<div className="min-w-0 flex-1 space-y-3">
				<div role="status">
					<p className="text-foreground font-bold">{paymentMessages.authorizedTitle}</p>
					<p className="text-muted-foreground mt-1 text-sm leading-relaxed">
						{paymentMessages.authorizedBody}
					</p>
				</div>
				<Button
					type="button"
					className="h-auto min-h-12 w-full rounded-sm px-2 py-3 text-base leading-snug font-bold text-balance whitespace-normal sm:w-auto sm:px-5"
					disabled={isCompleting}
					onClick={() =>
						void runCheckoutSubmission(checkout.id, handleComplete, () =>
							onError(paymentMessages.otherTab, "notice"),
						)
					}
				>
					{isCompleting ? (
						<span className="flex items-center gap-2">
							<LoadingSpinner />
							{t("creatingOrder")}
						</span>
					) : (
						t("completeOrder")
					)}
				</Button>
			</div>
		</div>
	);
};
