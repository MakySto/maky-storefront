"use client";

import { useTranslations } from "next-intl";
import { type FC } from "react";
import { CheckoutHeader } from "./checkout-header";
import { OrderSummary } from "./order-summary";
import { InformationStep } from "./information-step";
import { ShippingStep } from "./shipping-step";
import { PaymentStep } from "./payment-step";
import { ConfirmationStep } from "./confirmation-step";
import { useCheckout } from "@/checkout/hooks/use-checkout";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import { useUser } from "@/checkout/hooks/use-user";
import { useCustomerAttach } from "@/checkout/hooks/use-customer-attach";
import { CheckoutUnavailable } from "../checkout-unavailable";
import { EmptyCartPage } from "../empty-cart-page";
import { PageNotFound } from "../page-not-found";
import { checkoutGate } from "./checkout-gate";
import { CheckoutSkeleton } from "./checkout-skeleton";
import { PaymentCompletingScreen } from "./payment-completing-screen";
import { getCheckoutSteps, heldStep } from "./flow";
import type { ReviewInvitationBox } from "@/checkout/lib/review-invitation";
import { useCheckoutStep } from "@/checkout/hooks/use-checkout-step";
import { useCheckoutTransition } from "@/checkout/hooks/use-checkout-transition";
import { useCheckoutMeasurement } from "@/checkout/hooks/use-checkout-measurement";
import { useCheckoutPaymentBusy } from "@/checkout/hooks/use-checkout-payment-busy";
import { marketHref } from "@/lib/channel-map";

/**
 * Saleor checkout view with multi-step flow.
 *
 * Uses consistent step-by-step flow for all users.
 * For logged-in users with addresses, InformationStep shows address selector.
 * For guests, InformationStep shows address form.
 *
 * For digital products (isShippingRequired=false), shipping step is skipped.
 *
 * One responsive order summary. On narrow screens it precedes the form and can be expanded.
 */
export const SaleorCheckout: FC<{ reviewInvitation: ReviewInvitationBox | null }> = ({
	reviewInvitation,
}) => {
	const t = useTranslations("checkout");
	const { checkout, fetching: fetchingCheckout } = useCheckout();
	const { loadState } = useCheckoutData();
	const { loading: isAuthenticating } = useUser();

	// Auto-attach logged-in user to checkout (runs once, persists across step changes)
	useCustomerAttach();

	// For digital products, skip shipping step (1 = info, 2 = payment, 3 = confirmation)
	// For physical products, full flow (1 = info, 2 = shipping, 3 = payment, 4 = confirmation)
	const isShippingRequired = checkout?.isShippingRequired ?? true;

	// Current step + shallow `?step=` navigation (History API, no RSC re-run — B.4.3, MIGRATION 6).
	const { currentStep: addressStep, stepRef, goToStep } = useCheckoutStep(isShippingRequired);

	// Hold the view during a submission. useCheckoutStep also keeps a same-checkout history jump
	// on payment so a rejection remains visible after the controls unlock.
	const paymentBusy = useCheckoutPaymentBusy();
	const currentStep = heldStep(addressStep, paymentBusy, getCheckoutSteps(isShippingRequired));

	// Payment → order transition (B.8): while confirm/process/complete runs (incl. 3DS return),
	// the step UI must be unreachable so the shopper cannot trigger a second payment.
	const transition = useCheckoutTransition();

	// `begin_checkout` and `add_shipping_info` for the measurement (`lib/analytics/checkout-events.ts`).
	useCheckoutMeasurement(checkout, currentStep.id);

	// Why there is no checkout to show decides what is said (`checkout-gate`): an outage asks for another try,
	// an empty cart is called empty, and only a checkout that does not exist is "not found".
	const gate = checkoutGate({
		loadState,
		hasCheckout: Boolean(checkout),
		lineCount: checkout?.lines.length ?? 0,
		waiting: isAuthenticating || fetchingCheckout,
	});

	if (gate === "unavailable") {
		return <CheckoutUnavailable />;
	}

	if (gate === "not-found") {
		return <PageNotFound />;
	}

	if (gate === "skeleton") {
		return <CheckoutSkeleton />;
	}

	if (gate === "empty") {
		return <EmptyCartPage />;
	}

	if (transition === "completing") {
		return (
			<div className="bg-background @container/checkout min-h-screen overscroll-none wrap-anywhere">
				<CheckoutHeader locked />
				<main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 md:py-8 lg:px-8">
					<PaymentCompletingScreen />
				</main>
			</div>
		);
	}

	return (
		<div className="bg-background @container/checkout min-h-screen overscroll-none wrap-anywhere">
			{/* Header - full width, white background */}
			<CheckoutHeader
				step={currentStep.index}
				onStepClick={
					currentStep.id === "CONFIRMATION"
						? undefined
						: (stepIndex) => {
								// Find step by index to get its slug
								const steps = getCheckoutSteps(isShippingRequired);
								const step = steps.find((s) => s.index === stepIndex);
								if (step) {
									// Header only allows clicking prior steps — a backward jump, so replace.
									goToStep(step.id, "replace");
								}
							}
				}
				isShippingRequired={isShippingRequired}
				homeHref={checkout ? marketHref(checkout.channel.slug) : undefined}
				locked={paymentBusy}
			/>

			<main className="mx-auto max-w-7xl px-4 pb-10 sm:px-6 lg:px-8 @max-[18rem]/checkout:px-3">
				{currentStep.id !== "CONFIRMATION" && (
					<div className="relative isolate flex items-center py-4 sm:py-7 lg:py-8">
						<h1 className="before:bg-brand flex max-w-[65%] items-center gap-3 text-[1.75rem] leading-tight font-extrabold tracking-[-0.035em] before:h-0.5 before:w-6 before:shrink-0 sm:gap-4 sm:text-4xl sm:before:w-9 xl:text-[2.5rem] @max-[18rem]/checkout:max-w-full @max-[18rem]/checkout:before:hidden">
							{t("meta.title")}
						</h1>
						<div
							aria-hidden
							className="art-mountains bg-brand/60 pointer-events-none absolute inset-y-0 right-0 -z-10 w-1/3 lg:w-[37%] @max-[18rem]/checkout:hidden"
						/>
					</div>
				)}
				<div className="grid grid-cols-1 items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_37%] xl:gap-8">
					<div className="border-border bg-card min-w-0 overflow-hidden rounded-lg border lg:sticky lg:top-6 lg:col-start-2 lg:row-start-1">
						<OrderSummary checkout={checkout} locked={paymentBusy} />
					</div>
					<div className="border-border bg-card min-w-0 rounded-lg border p-4 sm:p-7 lg:col-start-1 lg:row-start-1 xl:p-8 @max-[18rem]/checkout:p-3">
						<div ref={stepRef} tabIndex={-1} className="outline-none">
							{currentStep.id === "INFO" && (
								<InformationStep
									checkout={checkout}
									reviewInvitation={reviewInvitation}
									onNext={() => goToStep(isShippingRequired ? "SHIPPING" : "PAYMENT")}
									onGoToPayment={() => goToStep("PAYMENT")}
								/>
							)}
							{currentStep.id === "SHIPPING" && (
								<ShippingStep
									checkout={checkout}
									onBack={() => goToStep("INFO", "replace")}
									onNext={() => goToStep("PAYMENT")}
									onGoToPayment={() => goToStep("PAYMENT")}
								/>
							)}
							{currentStep.id === "PAYMENT" && (
								<PaymentStep
									checkout={checkout}
									onBack={() => goToStep(isShippingRequired ? "SHIPPING" : "INFO", "replace")}
									onGoToInformation={() => goToStep("INFO", "replace")}
								/>
							)}
							{currentStep.id === "CONFIRMATION" && <ConfirmationStep checkout={checkout} />}
						</div>
					</div>
				</div>
			</main>
		</div>
	);
};
