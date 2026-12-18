import { type ReadonlyURLSearchParams } from "next/navigation";

export type CheckoutStepType = "INFO" | "SHIPPING" | "PAYMENT" | "CONFIRMATION";

interface CheckoutStep {
	id: CheckoutStepType;
	/** Message key under the `checkout.steps` namespace — translate at render, e.g. `t(`steps.${labelKey}`)` */
	labelKey: string;
	/** 1-based index for display */
	index: number;
	/** Semantic slug for URL (e.g., "?step=contact") */
	slug: string;
}

/**
 * Single source of truth for SaleorCheckout flow steps.
 * Handles conditional steps (like shipping) based on checkout state.
 */
export const getCheckoutSteps = (isShippingRequired: boolean): CheckoutStep[] => {
	const steps: Omit<CheckoutStep, "index">[] = [{ id: "INFO", labelKey: "information", slug: "contact" }];

	if (isShippingRequired) {
		steps.push({ id: "SHIPPING", labelKey: "shipping", slug: "shipping" });
	}

	steps.push(
		{ id: "PAYMENT", labelKey: "payment", slug: "payment" },
		{ id: "CONFIRMATION", labelKey: "confirmation", slug: "confirmation" },
	);

	// Add 1-based indices
	return steps.map((step, i) => ({
		...step,
		index: i + 1,
	}));
};

/**
 * Get the step number for a specific step type.
 */
export const getStepNumber = (type: CheckoutStepType, isShippingRequired: boolean): number => {
	const steps = getCheckoutSteps(isShippingRequired);
	const step = steps.find((s) => s.id === type);
	return step ? step.index : -1;
};

/**
 * Get the step definition for a given step number.
 */
export const getStepByNumber = (number: number, isShippingRequired: boolean): CheckoutStep | undefined => {
	const steps = getCheckoutSteps(isShippingRequired);
	return steps.find((s) => s.index === number);
};

/**
 * Get step definition from semantic slug (e.g., "shipping").
 */
export const getStepBySlug = (slug: string, isShippingRequired: boolean): CheckoutStep | undefined => {
	const steps = getCheckoutSteps(isShippingRequired);
	return steps.find((s) => s.slug === slug);
};

/**
 * Parse the current step from URL search params.
 * Defaults to the first step if missing or invalid.
 */
export const getCurrentStepFromParams = (
	searchParams: ReadonlyURLSearchParams,
	isShippingRequired: boolean,
): CheckoutStep => {
	const steps = getCheckoutSteps(isShippingRequired);
	const slug = searchParams.get("step");

	if (!slug) {
		return steps[0];
	}

	const step = steps.find((s) => s.slug === slug);
	return step || steps[0];
};

/**
 * The step to draw: the one the address names, except that a payment attempt in progress keeps the payment
 * step on screen. Back in the browser during the attempt changes `?step=` but not the screen, so the order
 * that is being paid for cannot be changed under the payment; the named step is shown once the attempt ends.
 */
export function heldStep(
	addressStep: CheckoutStep,
	paymentBusy: boolean,
	steps: readonly CheckoutStep[],
): CheckoutStep {
	if (!paymentBusy) return addressStep;
	return steps.find((step) => step.id === "PAYMENT") ?? addressStep;
}
