"use client";

import { CheckoutHeading } from "@/checkout/views/saleor-checkout/checkout-heading";

import { useState, useCallback, useEffect, useMemo, useRef, type FC } from "react";
import { Truck, Clock, Leaf, ChevronLeft, ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/ui/components/ui/button";
import { useLocale } from "@/providers/locale-provider";
import { cn } from "@/lib/utils";
import { type CheckoutFragment } from "@/checkout/graphql";
import { checkoutDeliveryMethodUpdateAction } from "@/checkout/lib/actions";
import {
	CheckoutSummaryContext,
	buildShippingSummaryRows,
	shippingMethodName,
} from "./checkout-summary-context";
import { useCheckout } from "@/checkout/hooks/use-checkout";
import { isCheckoutLockedCode } from "@/checkout/lib/b2b/contract";
import { customerDeliveryMethodId, customerDeliveryMethods } from "@/checkout/lib/cod";
import { useCheckoutB2b } from "@/checkout/providers/checkout-b2b";
import { PaymentLockRecovery } from "@/checkout/components/b2b/payment-lock-recovery";
import { formatShippingPrice } from "@/checkout/lib/utils/money";
import { localizeCountryName } from "@/checkout/lib/utils/locale";
import {
	resolvePersistedMethodId,
	resolveSoleMethodToAutoSave,
} from "@/checkout/lib/shipping-method-selection";
import { MobileStickyAction } from "./mobile-sticky-action";

interface ShippingStepProps {
	checkout: CheckoutFragment;
	onBack: () => void;
	onNext: () => void;
	/** The payment step, for "pay the original order" when a started payment keeps the delivery from changing. */
	onGoToPayment?: () => void;
}

export const ShippingStep: FC<ShippingStepProps> = ({
	checkout: initialCheckout,
	onBack,
	onNext,
	onGoToPayment,
}) => {
	const t = useTranslations("checkout");
	const { locale } = useLocale();
	// Use live checkout data that updates after mutations
	const { checkout: liveCheckout, fetching, refetch } = useCheckout();
	const checkout = liveCheckout || initialCheckout;

	// The cash-on-delivery versions of the methods are not deliveries of their own: the customer picks the delivery
	// here and the way of paying in the payment step (`lib/cod.ts`). With cash on delivery already chosen, the
	// delivery it belongs to reads as the chosen one, and picking it again changes nothing.
	const offeredMethods = checkout.shippingMethods;
	const shippingMethods = useMemo(() => customerDeliveryMethods(offeredMethods || []), [offeredMethods]);
	const hasShippingAddress = !!checkout.shippingAddress;
	// The fragment does not select __typename on deliveryMethod, so it is absent at runtime (same
	// class of bug as the summary "Method —" fix); the selection invariants live in
	// shipping-method-selection.ts (unit-tested there — vitest env has no DOM renderer).
	const currentMethodId = resolvePersistedMethodId(
		customerDeliveryMethodId(checkout.deliveryMethod?.id, offeredMethods || []),
		shippingMethods,
	);

	// Selection saves IMMEDIATELY on pick (summary + total must be truthful already on this
	// step); Continue only navigates. On a failed save the previous choice is restored.
	// The UI must never mark a method the server does not have: the only initial selection is
	// the server-persisted one. A sole available method is auto-SAVED (effect below), not just
	// visually preselected.
	const [selectedMethod, setSelectedMethod] = useState<string | undefined>(currentMethodId);
	const [isSavingMethod, setIsSavingMethod] = useState(false);
	const [isSubmittingLocal, setIsSubmittingLocal] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// A delivery change refused because a payment is in progress: the panel that ends the payment (contract revision 2,
	// §5) takes the place of the error line; the key starts it afresh each time.
	const [paymentLock, setPaymentLock] = useState({ key: 0, shown: false });
	const b2b = useCheckoutB2b();

	// Summary rows for context display
	const summaryRows = buildShippingSummaryRows(checkout, locale);

	const getMethodIcon = (name: string) => {
		const lowerName = name.toLowerCase();
		if (lowerName.includes("express") || lowerName.includes("fast")) return Clock;
		if (lowerName.includes("eco") || lowerName.includes("green")) return Leaf;
		return Truck;
	};

	const isEcoMethod = (name: string) => {
		const lowerName = name.toLowerCase();
		return lowerName.includes("eco") || lowerName.includes("green");
	};

	/** Persist a picked method and refresh the checkout context (live shipping + total). */
	const saveMethod = useCallback(
		async (methodId: string): Promise<boolean> => {
			const result = await checkoutDeliveryMethodUpdateAction(
				{
					checkoutId: checkout.id,
					deliveryMethodId: methodId,
				},
				locale,
			);

			const fieldErrors = result.data?.checkoutDeliveryMethodUpdate?.errors;
			if (fieldErrors?.some((fieldError) => isCheckoutLockedCode(fieldError.code))) {
				// A payment in progress, not a bad method (zadanie 02, §4).
				setPaymentLock((current) => ({ key: current.key + 1, shown: true }));
				return false;
			}
			if (result.error || fieldErrors?.length) {
				return false;
			}

			await refetch();
			// The delivery method is part of the company tax context: let the backend decide again. Not awaited —
			// the payment step confirms the state before anything can be paid, and a newer call supersedes this one.
			if (b2b.businessMode && b2b.euMarket) {
				void b2b.evaluate("evaluate");
			}
			return true;
		},
		[checkout.id, refetch, locale, b2b],
	);

	// The server-persisted method is the source of truth for what reads as selected. When it
	// (re)appears — hard refresh, back-navigation from Payment, refetch after save — mirror it,
	// unless the user already has a pick in flight.
	useEffect(() => {
		if (currentMethodId) {
			setSelectedMethod((prev) => prev ?? currentMethodId);
		}
	}, [currentMethodId]);

	// A sole available method is committed immediately and idempotently: save first, mark as
	// selected only after the server confirms (summary + total are then already truthful on this
	// step). One-shot per mount — a failed save leaves the method unselected for a manual pick,
	// never a retry loop. With multiple methods nothing is preselected until the user picks.
	const autoSaveRan = useRef(false);
	useEffect(() => {
		const soleMethodId = resolveSoleMethodToAutoSave(currentMethodId, shippingMethods);
		if (autoSaveRan.current || !soleMethodId) {
			return;
		}
		autoSaveRan.current = true;
		setIsSavingMethod(true);
		void saveMethod(soleMethodId)
			.then((saved) => {
				if (saved) {
					setSelectedMethod(soleMethodId);
				}
			})
			.finally(() => setIsSavingMethod(false));
	}, [currentMethodId, shippingMethods, saveMethod]);

	const handleSelectMethod = useCallback(
		async (methodId: string) => {
			if (isSavingMethod) {
				return;
			}

			const previous = selectedMethod;
			setSelectedMethod(methodId);
			setError(null);

			if (methodId === currentMethodId) {
				return;
			}

			setIsSavingMethod(true);
			try {
				setPaymentLock((current) => (current.shown ? { ...current, shown: false } : current));
				const saved = await saveMethod(methodId);
				if (!saved) {
					setSelectedMethod(previous);
					setError(t("shipping.methodSaveFailed"));
				}
			} finally {
				setIsSavingMethod(false);
			}
		},
		[currentMethodId, isSavingMethod, saveMethod, selectedMethod, t],
	);

	const handleSubmit = useCallback(
		async (event?: React.FormEvent) => {
			if (event) {
				event.preventDefault();
			}

			if (!selectedMethod) {
				setError(t("shipping.selectMethod"));
				// Focus the first radio option
				const firstRadio = document.querySelector('input[name="shipping"]') as HTMLElement;
				firstRadio?.focus();
				return;
			}

			if (isSavingMethod) {
				return;
			}

			// Selection is saved on pick — Continue just navigates. The mutation below is only
			// the retry path after a failed immediate save.
			if (selectedMethod === currentMethodId) {
				onNext();
				return;
			}

			setIsSubmittingLocal(true);
			setError(null);

			try {
				const saved = await saveMethod(selectedMethod);
				if (!saved) {
					setError(t("shipping.methodSaveFailed"));
					return;
				}
				onNext();
			} finally {
				setIsSubmittingLocal(false);
			}
		},
		[selectedMethod, currentMethodId, isSavingMethod, onNext, saveMethod, t],
	);

	const buttonText = isSubmittingLocal ? t("common.saving") : t("common.continueToPayment");

	return (
		<form className="space-y-6" onSubmit={handleSubmit}>
			{/* Summary Context */}
			<CheckoutSummaryContext checkout={checkout} rows={summaryRows} onGoToStep={() => onBack()} />

			{/* Shipping Methods */}
			<section className="space-y-4">
				<CheckoutHeading>{t("shipping.title")}</CheckoutHeading>

				{paymentLock.shown && b2b.config.uiEnabled ? (
					<PaymentLockRecovery
						key={paymentLock.key}
						checkoutId={checkout.id}
						channelSlug={checkout.channel.slug}
						localeSlug={locale}
						subject="details"
						onReleased={() => {
							// The customer picks the delivery again; nothing is changed for them.
							setError(null);
							void refetch();
						}}
						payOriginal={onGoToPayment ? { onClick: onGoToPayment } : undefined}
						finishOrder={onGoToPayment ? { onClick: onGoToPayment } : undefined}
					/>
				) : error ? (
					<p className="text-destructive text-sm" role="alert">
						{paymentLock.shown ? t("payment.checkoutLocked") : error}
					</p>
				) : null}

				{fetching ? (
					<div className="border-border flex items-center gap-3 rounded-lg border p-4">
						<div className="border-foreground h-5 w-5 animate-spin rounded-full border-2 border-t-transparent" />
						<p className="text-muted-foreground text-sm">{t("shipping.loadingMethods")}</p>
					</div>
				) : shippingMethods.length === 0 ? (
					<div className="border-status-warning/40 bg-status-warning-bg rounded-sm border p-4">
						<p className="text-status-warning text-sm">
							{!hasShippingAddress
								? t("shipping.noAddressYet")
								: (() => {
										const countryName = localizeCountryName(
											checkout.shippingAddress?.country?.code,
											checkout.shippingAddress?.country?.country,
											locale,
										);
										return countryName
											? t("shipping.noMethodsForCountry", { countryName })
											: t("shipping.noMethodsForCountryGeneric");
									})()}
						</p>
					</div>
				) : (
					<div className="space-y-3">
						{shippingMethods.map((method) => {
							const Icon = getMethodIcon(method.name);
							const isSelected = selectedMethod === method.id;
							const isEco = isEcoMethod(method.name);
							const priceDisplay = formatShippingPrice(method.price, locale);

							return (
								<label
									key={method.id}
									className={cn(
										"flex cursor-pointer items-center gap-3 rounded-sm border p-3.5 transition-colors sm:gap-4 sm:p-4 @max-[18rem]/checkout:flex-wrap",
										"has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-offset-2",
										isSelected
											? "bg-status-success-bg/60 border-cta ring-cta ring-1"
											: "hover:border-muted-foreground/50 border-border",
									)}
								>
									<input
										type="radio"
										name="shipping"
										value={method.id}
										checked={isSelected}
										disabled={isSavingMethod}
										onChange={() => void handleSelectMethod(method.id)}
										className="sr-only"
									/>
									<div
										className={cn(
											"flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
											isSelected ? "border-cta" : "border-muted-foreground/50",
										)}
									>
										{isSelected && <div className="bg-cta size-2.5 rounded-full" />}
									</div>
									<Icon
										aria-hidden
										className={cn(
											"hidden size-6 shrink-0 min-[370px]:block",
											isSelected || isEco ? "text-cta" : "text-brand",
										)}
									/>
									<div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-semibold">{shippingMethodName(method)}</span>
											{isEco && (
												<span className="bg-status-success-bg text-status-success rounded-full px-2 py-0.5 text-xs">
													{t("shipping.ecoBadge")}
												</span>
											)}
										</div>
										{method.minimumDeliveryDays && method.maximumDeliveryDays && (
											<p className="text-muted-foreground text-sm">
												{t("shipping.deliveryEstimate", {
													min: method.minimumDeliveryDays,
													max: method.maximumDeliveryDays,
												})}
											</p>
										)}
									</div>
									<span className="shrink-0 font-bold tabular-nums @max-[18rem]/checkout:basis-full">
										{priceDisplay}
									</span>
								</label>
							);
						})}
					</div>
				)}
			</section>

			{/* Navigation */}
			<div className="flex flex-wrap items-center justify-between gap-3">
				<button
					type="button"
					onClick={onBack}
					className="text-brand hover:text-brand-strong flex min-h-11 items-center gap-1 text-sm font-semibold transition-colors"
				>
					<ChevronLeft className="h-4 w-4" />
					{t("common.backToInformation")}
				</button>
				<Button
					type="submit"
					disabled={!selectedMethod || isSavingMethod || isSubmittingLocal}
					className="hidden min-h-13 rounded-sm px-6 text-base font-bold whitespace-normal md:flex"
				>
					{buttonText}
					<ArrowRight className="size-5 shrink-0" aria-hidden />
				</Button>
			</div>

			<MobileStickyAction
				label={isSavingMethod ? t("common.saving") : buttonText}
				isLoading={isSubmittingLocal || isSavingMethod}
				disabled={!selectedMethod}
			/>
		</form>
	);
};
