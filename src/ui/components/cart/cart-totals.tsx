"use client";

import { type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Truck } from "lucide-react";
import { formatPrice } from "@/config/locale";
import { cn } from "@/lib/utils";
import type { CartSummary } from "@/lib/cart-summary";

type Money = { amount: number; currency: string };

/** Both views share the same arithmetic and the same explanation when shipping is still unknown. */
export function CartTotals({
	surface,
	checkoutAction,
	locale,
	summary,
	subtotal,
	shipping,
	total,
}: {
	surface: "cart" | "drawer";
	checkoutAction?: ReactNode;
	locale: string;
	summary: CartSummary | null;
	subtotal: Money;
	shipping: Money;
	total: Money;
}) {
	const t = useTranslations("cart");
	const tSummary = useTranslations("checkout.summary");
	const { discount = 0, giftCard = 0, appliedDiscount = 0, voucherCode } = summary ?? {};
	const { currency } = total;
	// Without a summary (it could not be worked out) the price decides, as it did before the state was read.
	const shippingState = summary?.shippingState ?? (shipping.amount > 0 ? "chosen" : "pending");
	// Only the label and amount are announced together, even when the price stays the same.
	const totalRow = (
		<div
			aria-live="polite"
			aria-atomic="true"
			className={cn(
				"border-border-default flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t pt-4",
				Boolean(checkoutAction) && "max-md:block max-md:border-0 max-md:pt-0",
			)}
		>
			<dt
				className={cn(
					"font-semibold",
					Boolean(checkoutAction) &&
						"max-md:text-text-secondary max-md:text-[0.8125rem] max-md:leading-tight max-md:font-medium",
				)}
			>
				{shippingState === "pending" ? t("totalWithoutShipping") : t("total")}
			</dt>
			<dd
				className={cn(
					"ml-auto text-right text-2xl leading-tight font-extrabold tracking-tight tabular-nums",
					Boolean(checkoutAction) && "max-md:mt-0.5 max-md:text-left max-md:text-xl",
				)}
			>
				{formatPrice(total.amount, currency, locale)}
			</dd>
		</div>
	);
	const breakdown = (
		<dl className="text-text-primary space-y-3 text-sm [overflow-wrap:anywhere]">
			<div className="flex items-start justify-between gap-3">
				<dt className="text-text-secondary">{t("subtotal")}</dt>
				<dd className="text-right font-medium tabular-nums">
					{formatPrice(summary?.subtotal ?? subtotal.amount, subtotal.currency, locale)}
				</dd>
			</div>
			{/* Goods that are not shipped have no delivery row. A chosen delivery shows its price, 0 included. */}
			{shippingState !== "notRequired" && (
				<div className="flex items-start justify-between gap-3" data-testid={`${surface}-shipping`}>
					<dt className="text-text-secondary flex items-center gap-1.5">
						<Truck className="text-brand size-4 shrink-0" aria-hidden />
						{t("shipping")}
					</dt>
					<dd
						className="max-w-48 text-right font-medium tabular-nums"
						title={shippingState === "pending" ? t("shippingNextStepNote") : undefined}
					>
						{shippingState === "chosen"
							? formatPrice(shipping.amount, shipping.currency, locale)
							: t("shippingAtCheckout")}
					</dd>
				</div>
			)}
			{discount > 0 && (
				<div className="text-status-success flex justify-between gap-3" data-testid={`${surface}-discount`}>
					<dt>{voucherCode ? tSummary("discountCode", { code: voucherCode }) : tSummary("discount")}</dt>
					<dd className="shrink-0 font-semibold tabular-nums">−{formatPrice(discount, currency, locale)}</dd>
				</div>
			)}
			{giftCard > 0 && (
				<div className="text-status-success flex justify-between gap-3" data-testid={`${surface}-deduction`}>
					<dt>{tSummary("giftCard")}</dt>
					<dd className="shrink-0 font-semibold tabular-nums">−{formatPrice(giftCard, currency, locale)}</dd>
				</div>
			)}
			{!Boolean(checkoutAction) && totalRow}
			{/* The full cart already names this code and amount in its promo field. Never deduct it twice. */}
			{surface === "drawer" && appliedDiscount > 0 && (
				<div
					className="text-status-success flex justify-between gap-3 text-xs"
					data-testid="drawer-discount-applied"
				>
					<dt>
						{voucherCode
							? tSummary("discountAppliedCode", { code: voucherCode })
							: tSummary("discountApplied")}
					</dt>
					<dd className="shrink-0 tabular-nums">{formatPrice(appliedDiscount, currency, locale)}</dd>
				</div>
			)}
		</dl>
	);

	if (!checkoutAction) return breakdown;

	// One total and one action. On phones the row follows the bottom edge until it reaches its own
	// position after the breakdown. No placeholder, second tab stop, or overlay over the footer.
	return (
		<>
			<div className="max-md:border-border-default max-md:bg-surface-card max-md:rounded-md max-md:border max-md:p-4">
				<h2 className="mb-5 text-xl leading-tight font-bold tracking-tight sm:text-2xl">
					{tSummary("title")}
				</h2>
				{breakdown}
			</div>
			<div
				data-testid="cart-checkout"
				className="max-md:border-border-default max-md:bg-surface-card max-md:sticky max-md:bottom-[var(--consent-height,0px)] max-md:z-10 max-md:-mx-4 max-md:grid max-md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] max-md:items-center max-md:gap-x-3 max-md:gap-y-2 max-md:border-t max-md:px-4 max-md:pt-3 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-md:shadow-[0_-6px_20px_-14px_var(--text-secondary)] max-md:group-has-[input:focus]/cart:static max-md:sm:-mx-6 max-md:sm:px-6 md:mt-3 max-md:@max-[18rem]/cart:static max-md:@max-[18rem]/cart:grid-cols-1 [@media(max-height:32rem)]:static"
			>
				<dl className="text-text-primary min-w-0 text-sm wrap-anywhere">{totalRow}</dl>
				{checkoutAction}
			</div>
		</>
	);
}
