import { useCallback, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { useCheckoutSession } from "@/checkout/providers/checkout-session";
import {
	isCheckoutPaymentBusy,
	isCheckoutPaymentActive,
} from "@/checkout/lib/payment/checkout-payment-completion";

import {
	updateCheckoutQuery,
	useLiveCheckoutSearchParams,
	type CheckoutQueryHistory,
} from "@/checkout/lib/checkout-search-params";
import {
	getCheckoutSteps,
	getCurrentStepFromParams,
	type CheckoutStepType,
} from "@/checkout/views/saleor-checkout/flow";

/**
 * Shallow `?step=` routing for the checkout SPA (Track B.4.3, MIGRATION step 6).
 *
 * The current step is derived from the LIVE URL query (via `useLiveCheckoutSearchParams`), and
 * `goToStep` writes `?step=` through the History API (`updateCheckoutQuery`) — NOT `router.push`
 * — so switching steps never re-runs the checkout RSC page. Advancing via Continue uses
 * `history: "push"` (the default) so browser Back walks the steps; backward jumps pass `"replace"`
 * to keep the history clean.
 */
export function useCheckoutStep(isShippingRequired: boolean) {
	const { checkoutId } = useCheckoutSession();
	const serverSearchParams = useSearchParams();
	const searchParams = useLiveCheckoutSearchParams(serverSearchParams);
	const currentStep = getCurrentStepFromParams(searchParams, isShippingRequired);
	const stepRef = useRef<HTMLDivElement>(null);

	// A browser history jump within this checkout must not discard a pending result.
	// Replace just this step, never push, intercept an exit or replay a submission.
	useEffect(() => {
		const path = window.location.pathname;
		const id = new URLSearchParams(window.location.search).get("checkout");
		const keepAttemptVisible = () => {
			const params = new URLSearchParams(window.location.search);
			if (
				window.location.pathname !== path ||
				params.get("checkout") !== id ||
				params.get("step") === "payment"
			)
				return;
			if (isCheckoutPaymentBusy() || isCheckoutPaymentActive(params, checkoutId ?? id)) {
				updateCheckoutQuery({ step: "payment" }, { history: "replace" });
			}
		};
		window.addEventListener("popstate", keepAttemptVisible, true);
		return () => window.removeEventListener("popstate", keepAttemptVisible, true);
	}, [checkoutId]);

	const goToStep = useCallback(
		(stepType: CheckoutStepType, history: CheckoutQueryHistory = "push") => {
			const step = getCheckoutSteps(isShippingRequired).find((s) => s.id === stepType);
			if (!step) return;
			updateCheckoutQuery({ step: step.slug }, { history });
		},
		[isShippingRequired],
	);

	// Scroll to top and focus the step container on step change (mobile UX + a11y).
	useEffect(() => {
		window.scrollTo({ top: 0, behavior: "instant" });
		stepRef.current?.focus();
	}, [currentStep.id]);

	return { currentStep, stepRef, goToStep };
}
