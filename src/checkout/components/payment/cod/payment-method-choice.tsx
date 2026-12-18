"use client";

import { CheckoutHeading } from "@/checkout/views/saleor-checkout/checkout-heading";

import { useState, type FC } from "react";
import { Banknote, CreditCard } from "lucide-react";
import { useTranslations } from "next-intl";
import { type CheckoutFragment } from "@/checkout/graphql";
import { Button } from "@/ui/components/ui/button";
import { cn } from "@/lib/utils";
import { checkoutDeliveryMethodUpdateAction } from "@/checkout/lib/actions";
import { isCheckoutLockedCode } from "@/checkout/lib/b2b/contract";
import { codOffer, codTotal, isWithinCodMax, type CodOffer } from "@/checkout/lib/cod";
import { runCheckoutSubmission } from "@/checkout/lib/payment/order-submit-gate";
import { hasPaymentQuote, type PaymentChoiceState } from "@/checkout/lib/payment/payment-quote";
import { rethrowNextInternalError } from "@/checkout/lib/rethrow-next-internal-error";
import { getCheckoutPayAmount } from "@/checkout/lib/payment/checkout-pay-amount";
import { formatMoneyWithFallback } from "@/checkout/lib/utils/money";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import { useLocale } from "@/providers/locale-provider";

type PaymentMethodChoiceProps = {
	checkout: CheckoutFragment;
	offer: CodOffer;
	disabled?: boolean;
	removeOnly?: boolean;
	/** Tells the step a choice is being saved, so nothing can be ordered or paid on the total that is about to change. */
	onChoiceChange: (choice: PaymentChoiceState) => void;
};

type Way = "online" | "cod";

/**
 * Online payment or cash on delivery, where the chosen delivery has a cash-on-delivery version (`lib/cod.ts`).
 * The choice is saved at once (it changes the total by the fee); on a failed save the previous choice stays.
 */
export const PaymentMethodChoice: FC<PaymentMethodChoiceProps> = ({
	checkout,
	offer,
	disabled,
	removeOnly,
	onChoiceChange,
}) => {
	const t = useTranslations("checkout.payment");
	const { locale } = useLocale();
	const { refreshCheckout, setCheckout } = useCheckoutData();
	const [saving, setSaving] = useState<Way | null>(null);
	const [error, setError] = useState<string | null>(null);

	const currency = checkout.totalPrice?.gross?.currency;
	const money = (amount: number) => formatMoneyWithFallback(currency ? { amount, currency } : null, locale);
	const withinMax = isWithinCodMax(offer, codTotal(offer, getCheckoutPayAmount(checkout)));
	const current: Way = offer.selected ? "cod" : "online";
	// While a save is on its way the picked option reads as chosen; a failed save puts the stored one back.
	const shown = saving ?? current;

	const choose = async (way: Way) => {
		if (saving || disabled || way === current) return;
		if (way === "cod" && !withinMax) return;

		// The same gate protects order handlers (including the wallet callback) before React
		// has a chance to disable the controls, and refuses a change during a submission.
		await runCheckoutSubmission(
			checkout.id,
			async () => {
				setError(null);
				setSaving(way);
				onChoiceChange("saving");
				const deliveryMethodId = way === "cod" ? offer.cod.id : offer.base.id;
				let verified = false;
				try {
					let locked = false;
					try {
						const result = await checkoutDeliveryMethodUpdateAction(
							{ checkoutId: checkout.id, deliveryMethodId },
							locale,
						);
						const fieldErrors = result.data?.checkoutDeliveryMethodUpdate?.errors;
						locked = Boolean(fieldErrors?.some((fieldError) => isCheckoutLockedCode(fieldError.code)));
					} catch (error) {
						// The write may have reached Saleor even when its reply was lost.
						rethrowNextInternalError(error);
					}

					const quote = await refreshCheckout({ updateState: false });
					if (!hasPaymentQuote(checkout, quote)) return;
					setCheckout(quote);
					verified = true;
					if (locked) {
						setError(t("checkoutLocked"));
					} else if (
						quote.deliveryMethod?.id !== deliveryMethodId ||
						Boolean(codOffer(quote)?.selected) !== (way === "cod")
					) {
						setError(t("methodChangeFailed"));
					}
				} catch (error) {
					rethrowNextInternalError(error);
					// A failed read leaves the last confirmed choice visible. Only a fresh read can unlock submission.
				} finally {
					setSaving(null);
					onChoiceChange(verified ? "ready" : "unverified");
				}
			},
			() => setError(t("otherTab")),
		);
	};

	// A covered or partially covered checkout can only remove COD. Use the same
	// lock, billing total refresh and failure handling as an ordinary switch.
	if (removeOnly) {
		return offer.selected ? (
			<div>
				<Button
					type="button"
					className="h-auto min-h-12 whitespace-normal"
					disabled={Boolean(saving) || disabled}
					onClick={() => void choose("online")}
				>
					{t("removeCod")}
				</Button>
				{error && (
					<p className="text-destructive text-sm" role="alert">
						{error}
					</p>
				)}
			</div>
		) : null;
	}

	const options: Array<{
		way: Way;
		icon: typeof CreditCard;
		label: string;
		note: string;
		price: string | null;
		unavailable: boolean;
	}> = [
		{
			way: "online",
			icon: CreditCard,
			label: t("methodOnline"),
			note: t("methodOnlineNote"),
			price: null,
			unavailable: false,
		},
		{
			way: "cod",
			icon: Banknote,
			label: t("methodCod"),
			note: withinMax || offer.max === null ? t("methodCodNote") : t("codOverMax", { max: money(offer.max) }),
			price: offer.fee > 0 ? `+${money(offer.fee)}` : null,
			unavailable: !withinMax,
		},
	];

	return (
		<section className="space-y-4" data-testid="payment-method-choice">
			<CheckoutHeading>{t("methodTitle")}</CheckoutHeading>
			{error ? (
				<p className="text-destructive text-sm" role="alert">
					{error}
				</p>
			) : null}
			<div className="space-y-3">
				{options.map(({ way, icon: Icon, label, note, price, unavailable }) => {
					const isSelected = shown === way;
					const isDisabled = Boolean(saving) || Boolean(disabled) || (unavailable && !isSelected);
					return (
						<label
							key={way}
							data-testid={`payment-method-${way}`}
							className={cn(
								"flex min-h-14 items-center gap-3 rounded-sm border p-3.5 transition-colors sm:gap-4 sm:p-4 @max-[18rem]/checkout:flex-wrap",
								"has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-offset-2",
								isSelected ? "bg-status-success-bg/60 border-cta ring-cta ring-1" : "border-border",
								isDisabled && !isSelected
									? "cursor-not-allowed opacity-60"
									: "hover:border-muted-foreground/50 cursor-pointer",
							)}
						>
							<input
								type="radio"
								name="payment-method"
								value={way}
								checked={isSelected}
								disabled={isDisabled}
								onChange={() => void choose(way)}
								className="sr-only"
							/>
							<div
								className={cn(
									"flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
									isSelected ? "border-cta" : "border-muted-foreground/50",
								)}
							>
								{isSelected && <div className="bg-cta size-2.5 rounded-full" />}
							</div>
							<Icon
								aria-hidden
								className={cn(
									"hidden size-6 shrink-0 min-[370px]:block",
									isSelected ? "text-cta" : "text-brand",
								)}
							/>
							<div className="min-w-0 flex-1">
								<span className="block font-semibold [overflow-wrap:anywhere]">{label}</span>
								<span
									className={cn(
										"block text-sm",
										unavailable ? "text-status-warning" : "text-muted-foreground",
									)}
								>
									{note}
								</span>
							</div>
							{price ? (
								<span className="shrink-0 font-bold tabular-nums @max-[18rem]/checkout:basis-full">
									{price}
								</span>
							) : null}
						</label>
					);
				})}
			</div>
		</section>
	);
};
