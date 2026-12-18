"use client";

import { useTranslations } from "next-intl";
import { Truck } from "lucide-react";
import { formatPrice } from "@/config/locale";
import type { CartSummary } from "@/lib/cart-summary";

type Money = { amount: number; currency: string };

/** Both views share the same arithmetic and the same explanation when shipping is still unknown. */
export function CartTotals({
	surface,
	locale,
	summary,
	subtotal,
	shipping,
	total,
}: {
	surface: "cart" | "drawer";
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
	return (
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
			{/* Include the label for context when delivery changes, even if the price stays the same. */}
			<div
				aria-live="polite"
				aria-atomic="true"
				className="border-border-default flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t pt-4"
			>
				<dt className="font-semibold">
					{shippingState === "pending" ? t("totalWithoutShipping") : t("total")}
				</dt>
				<dd className="ml-auto text-right text-2xl leading-tight font-extrabold tracking-tight tabular-nums">
					{formatPrice(total.amount, currency, locale)}
				</dd>
			</div>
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
}
