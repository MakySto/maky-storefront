"use client";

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
import { getCheckoutSteps } from "./flow";
import { useCheckoutStep } from "@/checkout/hooks/use-checkout-step";
import { useCheckoutTransition } from "@/checkout/hooks/use-checkout-transition";
import { useCheckoutMeasurement } from "@/checkout/hooks/use-checkout-measurement";

/**
 * Saleor checkout view with multi-step flow.
 *
 * Uses consistent step-by-step flow for all users.
 * For logged-in users with addresses, InformationStep shows address selector.
 * For guests, InformationStep shows address form.
 *
 * For digital products (isShippingRequired=false), shipping step is skipped.
 *
 * Layout: Full-width header, centered two-column content on gray background.
 */
export const SaleorCheckout: FC = () => {
	const { checkout, fetching: fetchingCheckout } = useCheckout();
	const { loadState } = useCheckoutData();
	const { loading: isAuthenticating } = useUser();

	// Auto-attach logged-in user to checkout (runs once, persists across step changes)
	useCustomerAttach();

	// For digital products, skip shipping step (1 = info, 2 = payment, 3 = confirmation)
	// For physical products, full flow (1 = info, 2 = shipping, 3 = payment, 4 = confirmation)
	const isShippingRequired = checkout?.isShippingRequired ?? true;

	// Current step + shallow `?step=` navigation (History API, no RSC re-run — B.4.3, MIGRATION 6).
	const { currentStep, stepRef, goToStep } = useCheckoutStep(isShippingRequired);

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
			<div className="bg-secondary min-h-screen overscroll-none">
				<CheckoutHeader step={99} onStepClick={() => {}} isShippingRequired={isShippingRequired} />
				<main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 md:py-8 lg:px-8">
					<PaymentCompletingScreen />
				</main>
			</div>
		);
	}

	return (
		<div className="bg-secondary min-h-screen overscroll-none">
			{/* Header - full width, white background */}
			<CheckoutHeader
				step={currentStep.index}
				onStepClick={(stepIndex) => {
					// Find step by index to get its slug
					const steps = getCheckoutSteps(isShippingRequired);
					const step = steps.find((s) => s.index === stepIndex);
					if (step) {
						// Header only allows clicking prior steps — a backward jump, so replace.
						goToStep(step.id, "replace");
					}
				}}
				isShippingRequired={isShippingRequired}
			/>

			{/* Main content - centered, same max-width as main page */}
			{/* pb-24 on mobile accounts for the fixed bottom action bar */}
			<main className="mx-auto max-w-7xl px-4 py-6 pb-24 sm:px-6 md:py-8 md:pb-8 lg:px-8">
				{/* Two column layout: ~70% Form + ~30% Summary */}
				<div className="flex flex-col gap-8 md:flex-row">
					{/* Left column: Form (~70%) */}
					<div className="min-w-0 flex-1">
						{/* Mobile Order Summary - collapsible, inside scrollable content */}
						<div className="border-border bg-card mb-4 overflow-hidden rounded-lg border md:hidden">
							<OrderSummary checkout={checkout} />
						</div>
						<div className="border-border bg-card rounded-lg border p-6 md:p-8">
							<div ref={stepRef} tabIndex={-1} className="outline-none">
								{currentStep.id === "INFO" && (
									<InformationStep
										checkout={checkout}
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

					{/* Right column: Summary (~30%) - hidden on mobile, shown on desktop */}
					<div className="hidden md:block md:shrink-0 md:basis-[30%]">
						<div className="border-border bg-card overflow-hidden rounded-lg border md:sticky md:top-8">
							<OrderSummary checkout={checkout} />
						</div>
					</div>
				</div>
			</main>
		</div>
	);
};
