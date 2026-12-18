"use client";

import { useId, useState, type FC } from "react";
import { useTranslations } from "next-intl";
import { useCheckoutB2b } from "@/checkout/providers/checkout-b2b";
import { Tag, ChevronDown, ShoppingBag, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { marketHref } from "@/lib/channel-map";
import { cn } from "@/lib/utils";
import { type CheckoutFragment, type OrderFragment } from "@/checkout/graphql";
import { localeConfig } from "@/config/locale";
import { useLocale } from "@/providers/locale-provider";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";
import { localizedAttributeValues, localizedName, orderLineName } from "@/checkout/lib/summary-line-names";
import { summaryAmounts } from "@/checkout/lib/summary-amounts";
import { codFeeInDelivery, isCodDelivery } from "@/checkout/lib/cod";
import type { MetadataItem } from "@/lib/tyre-size/line-metadata";
import { TyreChoiceLine } from "@/ui/components/cart/tyre-choice-line";

// ============================================================================
// Types
// ============================================================================

interface LineItem {
	id: string;
	quantity: number;
	/** In the market's language; also the photo's alt, since Saleor's alt is CFM's Slovak text. */
	name: string;
	attributes: string[];
	imageUrl?: string | null;
	totalAmount: number;
	/** What the line costs without a discount code (catalogue price times quantity), when that is known. */
	listTotal: number | null;
	/** The line's public metadata: where a snow chain or sock carries the tyre size the customer chose. */
	metadata?: readonly MetadataItem[] | null;
}

interface OrderSummaryData {
	lines: LineItem[];
	currency: string;
	subtotal: number;
	shipping: number;
	/**
	 * VAT CONTAINED IN `total`, never added to it — Saleor's `TaxedMoney.tax`, the
	 * difference the server itself computed between net and gross. Every other amount
	 * in this summary is `gross`, so this is the "z toho DPH" figure and nothing else.
	 *
	 * It is read, never derived. A rate applied in the browser would be a second
	 * opinion on a number that goes on a tax document: it would disagree with the
	 * invoice the moment an order mixes rates, carries a discount, or ships to a
	 * market on destination VAT — and the storefront would be the one that is wrong.
	 */
	tax: number;
	/** What a discount code took off, as Saleor reports it. Where it is shown is `summaryAmounts`' decision. */
	discount: number;
	/** The listed price of the chosen delivery, when it is known: a delivery code is shown against it. */
	shippingListPrice: number | null;
	/** The discount code itself, named beside the amount it took off. */
	voucherCode: string | null;
	/** Known for a checkout; a placed order's query does not carry its gift cards. */
	hasGiftCard?: boolean;
	/** The cash-on-delivery fee inside the delivery price, when the checkout is on cash on delivery (`lib/cod.ts`). */
	codFee: number;
	/** A delivery was chosen, so a delivery price of 0 is a price (a free-delivery code), not "not known yet". */
	shippingChosen: boolean;
	total: number;
}

interface OrderSummaryProps {
	checkout?: CheckoutFragment;
	order?: OrderFragment;
	/** A payment is in progress: the way back to the cart is shown but leads nowhere until it has ended. */
	locked?: boolean;
}

// ============================================================================
// Data Adapters
// ============================================================================

/** A unit price times the quantity, to the cent; null when the unit price is not known. */
function listTotalOf(unitPrice: number | null | undefined, quantity: number): number | null {
	if (typeof unitPrice !== "number" || !Number.isFinite(unitPrice)) return null;
	return Math.round(unitPrice * quantity * 100) / 100;
}

function extractCheckoutData(checkout: CheckoutFragment, productNameFallback: string): OrderSummaryData {
	const lines: LineItem[] = checkout.lines.map((line) => {
		const variantImage = line.variant?.media?.find((m) => m.type === "IMAGE");
		const productImage = line.variant?.product?.media?.find((m) => m.type === "IMAGE");
		const image = variantImage || productImage;
		// The market's own language: translation first, the Slovak base row only as the fallback.
		const attributes = localizedAttributeValues(line.variant?.attributes);

		return {
			id: line.id,
			quantity: line.quantity,
			name: localizedName(line.variant?.product, productNameFallback),
			attributes,
			imageUrl: image?.url,
			totalAmount: line.totalPrice?.gross?.amount || 0,
			listTotal: listTotalOf(line.variant?.pricing?.price?.gross?.amount, line.quantity),
			metadata: line.metadata,
		};
	});
	const chosenDelivery = checkout.shippingMethods?.find(
		(method) => method.id === checkout.deliveryMethod?.id,
	);

	return {
		lines,
		currency: checkout.totalPrice?.gross?.currency || localeConfig.fallbackCurrency,
		subtotal: checkout.subtotalPrice?.gross?.amount || 0,
		shipping: checkout.shippingPrice?.gross?.amount || 0,
		tax: checkout.totalPrice?.tax?.amount || 0,
		discount: checkout.discount?.amount || 0,
		shippingListPrice: chosenDelivery?.price?.amount ?? null,
		codFee: codFeeInDelivery(checkout),
		voucherCode: checkout.voucherCode?.trim() || null,
		hasGiftCard: (checkout.giftCards?.length ?? 0) > 0,
		shippingChosen: Boolean(checkout.deliveryMethod),
		total: checkout.totalPrice?.gross?.amount || 0,
	};
}

function extractOrderData(order: OrderFragment, productNameFallback: string): OrderSummaryData {
	const lines: LineItem[] = order.lines.map((line) => {
		const attributes = localizedAttributeValues(line.variant?.attributes);

		return {
			id: line.id,
			quantity: line.quantity,
			name: orderLineName(line, productNameFallback),
			attributes,
			imageUrl: line.thumbnail?.url,
			totalAmount: line.totalPrice?.gross?.amount || 0,
			listTotal: listTotalOf(line.undiscountedUnitPrice?.gross?.amount, line.quantity),
			metadata: line.metadata,
		};
	});

	const discount = order.discounts?.reduce((sum, d) => sum + (d.amount?.amount || 0), 0) || 0;

	return {
		lines,
		currency: order.total?.gross?.currency || localeConfig.fallbackCurrency,
		subtotal: order.subtotal?.gross?.amount || 0,
		shipping: order.shippingPrice?.gross?.amount || 0,
		tax: order.total?.tax?.amount || 0,
		discount,
		shippingListPrice: null,
		// A placed order carries its own delivery method only, not the one it was the cash-on-delivery version of:
		// the fee stays inside the delivery row there.
		codFee: 0,
		voucherCode: order.voucher?.code?.trim() || null,
		shippingChosen: Boolean(order.deliveryMethod),
		total: order.total?.gross?.amount || 0,
	};
}

// ============================================================================
// Component
// ============================================================================

export const OrderSummary: FC<OrderSummaryProps> = ({ checkout, order, locked = false }) => {
	const t = useTranslations("checkout");
	const { locale } = useLocale();
	const tCart = useTranslations("cart");
	// "Bez DPH — oslobodené podľa § 43" only on the backend's EXEMPT decision for this checkout — never because
	// the tax happens to be 0 (export, a 100 % discount and a zero price all show 0 too).
	const b2b = useCheckoutB2b();
	const showB2bExemption = Boolean(checkout) && b2b.outcome?.kind === "exempt";

	// The receipt is open by default. A checkout starts with the form in view.
	const [isExpanded, setIsExpanded] = useState(Boolean(order));
	const contentId = useId();

	// Extract data from either checkout or order
	const productNameFallback = t("summary.productFallback");
	const data = checkout
		? extractCheckoutData(checkout, productNameFallback)
		: order
			? extractOrderData(order, productNameFallback)
			: null;

	if (!data) {
		return null;
	}

	const { lines, currency, tax, voucherCode, shippingChosen, total } = data;
	// A discount code is taken out of the rows Saleor reduced and gets a row of its own, where the figures prove
	// where it went; a gift card always has one (`summary-amounts.ts`).
	const amounts = summaryAmounts({
		subtotal: data.subtotal,
		shipping: data.shipping,
		total,
		discount: data.discount,
		hasGiftCard: data.hasGiftCard,
		lines: lines.map((line) => ({ total: line.totalAmount, listTotal: line.listTotal })),
		shippingListPrice: data.shippingListPrice,
		codFee: data.codFee,
	});
	const { subtotal, shipping, appliedDiscount } = amounts;
	const lineTotal = (index: number) => amounts.lineTotals?.[index] ?? lines[index].totalAmount;
	const itemCount = lines.reduce((acc, line) => acc + line.quantity, 0);

	const formatMoney = (amount: number) => {
		return new Intl.NumberFormat(locale, {
			style: "currency",
			currency,
		}).format(amount);
	};

	const withoutShipping = checkout?.isShippingRequired && !shippingChosen && shipping === 0;

	return (
		<article>
			<button
				type="button"
				onClick={() => setIsExpanded(!isExpanded)}
				className="focus-visible:ring-ring flex min-h-16 w-full items-center gap-2 px-3 py-3 text-left focus-visible:ring-2 focus-visible:ring-inset min-[370px]:gap-3 min-[370px]:px-4 lg:hidden @max-[18rem]/checkout:flex-wrap"
				aria-expanded={isExpanded}
				aria-controls={contentId}
			>
				<span
					className="bg-background border-border hidden size-11 shrink-0 overflow-hidden rounded-sm border min-[360px]:grid min-[360px]:place-items-center @max-[18rem]/checkout:hidden"
					aria-hidden
				>
					{lines[0]?.imageUrl ? (
						<ResilientProductImage
							src={lines[0].imageUrl}
							alt=""
							width={44}
							height={44}
							className="size-full object-contain mix-blend-multiply"
						/>
					) : (
						<ShoppingBag className="text-brand size-5" />
					)}
				</span>
				<span className="min-w-0 flex-1 text-[0.8125rem] leading-tight font-bold [overflow-wrap:anywhere] min-[390px]:text-sm @max-[18rem]/checkout:basis-full">
					{t("summary.title")}
					<span className="text-muted-foreground mt-1 block text-xs font-medium">
						{tCart("items", { count: itemCount })}
					</span>
					<span className="sr-only">{isExpanded ? t("summary.hideSummary") : t("summary.showSummary")}</span>
				</span>
				<span className="max-w-[42%] text-right text-base font-extrabold tracking-tight tabular-nums min-[390px]:text-lg @max-[18rem]/checkout:max-w-full @max-[18rem]/checkout:flex-1 @max-[18rem]/checkout:text-left">
					{withoutShipping ? (
						<span className="text-muted-foreground mb-0.5 block text-xs leading-tight font-medium tracking-normal text-balance [overflow-wrap:anywhere]">
							{tCart("totalWithoutShipping")}
						</span>
					) : (
						<span className="sr-only">{tCart("total")} </span>
					)}
					{formatMoney(total)}
				</span>
				<ChevronDown
					aria-hidden
					className={cn(
						"text-brand size-4 shrink-0 motion-safe:transition-transform",
						isExpanded && "rotate-180",
					)}
				/>
			</button>
			<header className="hidden items-center gap-3 px-5 py-5 lg:flex xl:px-6">
				<ShoppingBag aria-hidden className="text-brand size-5 shrink-0" />
				<h2 className="text-xl leading-tight font-bold tracking-tight text-balance">{t("summary.title")}</h2>
				<span className="text-muted-foreground ml-auto text-right text-xs font-medium">
					{tCart("items", { count: itemCount })}
				</span>
			</header>

			<div id={contentId} className="order-summary-content" data-expanded={isExpanded}>
				<div className="order-summary-inner">
					{/* Products */}
					<section className="border-border border-t">
						<ul className="divide-border-subtle max-h-80 divide-y overflow-y-auto px-4 lg:px-5 xl:px-6">
							{lines.map((line, index) => (
								<li
									key={line.id}
									className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 py-5 @max-[18rem]/checkout:flex @max-[18rem]/checkout:flex-col @max-[18rem]/checkout:items-start"
								>
									{/* Product image with quantity badge */}
									<figure className="relative row-span-2 self-start">
										<span className="bg-brand text-brand-text absolute -top-1.5 -right-1.5 z-10 grid min-h-5 min-w-5 place-items-center rounded-full px-1 text-[0.6875rem] font-semibold tabular-nums">
											{line.quantity}
										</span>
										<div className="border-border bg-background size-16 overflow-hidden rounded-sm border xl:size-[4.75rem]">
											{line.imageUrl ? (
												<ResilientProductImage
													src={line.imageUrl}
													alt={line.name}
													width={76}
													height={76}
													className="size-full object-contain object-center mix-blend-multiply"
												/>
											) : (
												<div className="text-muted-foreground flex h-full w-full items-center justify-center">
													<Tag className="h-5 w-5" />
												</div>
											)}
										</div>
									</figure>

									{/* Product details */}
									<div className="flex min-w-0 flex-1 flex-col justify-center">
										<p className="text-sm leading-snug font-semibold [overflow-wrap:anywhere]">{line.name}</p>
										{line.attributes.length > 0 && (
											<p className="text-muted-foreground mt-0.5 text-xs break-words">
												{line.attributes.join(" / ")}
											</p>
										)}
										<TyreChoiceLine metadata={line.metadata} className="mt-0.5" />
									</div>

									{/* Price */}
									<data
										value={lineTotal(index)}
										className="col-start-2 text-base font-bold tracking-tight tabular-nums"
									>
										{formatMoney(lineTotal(index))}
									</data>
								</li>
							))}
						</ul>
					</section>

					{/* Amounts */}
					<section className="border-border bg-background/50 border-t p-4 lg:p-5 xl:p-6">
						<dl className="space-y-2.5 text-sm font-medium tabular-nums">
							<div className="flex justify-between @max-[18rem]/checkout:flex-wrap">
								<dt className="text-muted-foreground">{tCart("subtotal")}</dt>
								<dd>{formatMoney(subtotal)}</dd>
							</div>
							{(checkout
								? checkout.isShippingRequired
								: shippingChosen || shipping > 0 || order?.shippingAddress) && (
								<div className="flex justify-between gap-3 @max-[18rem]/checkout:flex-wrap">
									<dt className="text-muted-foreground">
										{tCart("shipping")}
										{isCodDelivery(order?.deliveryMethod) && ` + ${t("summary.codFee")}`}
									</dt>
									<dd>{shipping > 0 || shippingChosen ? formatMoney(shipping) : "—"}</dd>
								</div>
							)}
							{amounts.codFee > 0 && (
								<div
									className="flex justify-between gap-3 @max-[18rem]/checkout:flex-wrap"
									data-testid="summary-cod-fee"
								>
									<dt className="text-muted-foreground">{t("summary.codFee")}</dt>
									<dd className="shrink-0">{formatMoney(amounts.codFee)}</dd>
								</div>
							)}
							{amounts.discount > 0 && (
								<div
									className="text-status-success flex justify-between gap-3 @max-[18rem]/checkout:flex-wrap"
									data-testid="summary-discount"
								>
									<dt className="min-w-0 break-words">
										{voucherCode ? t("summary.discountCode", { code: voucherCode }) : t("summary.discount")}
									</dt>
									<dd className="shrink-0">−{formatMoney(amounts.discount)}</dd>
								</div>
							)}
							{amounts.giftCard > 0 && (
								<div
									className="text-status-success flex justify-between gap-3 @max-[18rem]/checkout:flex-wrap"
									data-testid="summary-deduction"
								>
									<dt>{t("summary.giftCard")}</dt>
									<dd className="shrink-0">−{formatMoney(amounts.giftCard)}</dd>
								</div>
							)}
						</dl>

						{/* Total */}
						<div className="border-border mt-4 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 border-t pt-4">
							<span className="font-bold">
								{withoutShipping ? tCart("totalWithoutShipping") : t("summary.total")}
							</span>
							<data
								value={total}
								className="text-2xl font-extrabold tracking-tight tabular-nums xl:text-[1.75rem]"
							>
								{formatMoney(total)}
							</data>
						</div>

						{/*
						 * VAT belongs UNDER the total, not in the list above it. Every row in that
						 * dl is an addend; the tax is already inside the gross figures, so a row up
						 * there would invite the reader to add it to the total a second time.
						 *
						 * Hidden at zero rather than shown as 0,00: until a delivery address is
						 * known Saleor has nothing to compute the tax against, and "z toho DPH
						 * 0,00 €" under a VAT-inclusive total is a false statement, not an empty
						 * one. It is also how a market that carries no EU VAT renders — no branch
						 * on the market, and no VAT policy decided here.
						 */}
						{tax > 0 && (
							<p className="text-muted-foreground mt-1 flex justify-between gap-2 text-[0.8125rem] tabular-nums @max-[18rem]/checkout:flex-wrap">
								<span>{t("summary.vatIncluded")}</span>
								<data value={tax}>{formatMoney(tax)}</data>
							</p>
						)}
						{/*
						 * A discount code that could not be taken out of the rows above (`summary-amounts`): Saleor has
						 * already taken it off them, so it is a statement about the total and not one more thing to subtract.
						 */}
						{appliedDiscount > 0 && (
							<p
								className="text-status-success mt-1 flex justify-between gap-3 text-xs tabular-nums @max-[18rem]/checkout:flex-wrap"
								data-testid="summary-applied-discount"
							>
								<span className="min-w-0 break-words">
									{voucherCode
										? t("summary.discountAppliedCode", { code: voucherCode })
										: t("summary.discountApplied")}
								</span>
								<data value={appliedDiscount} className="shrink-0">
									{formatMoney(appliedDiscount)}
								</data>
							</p>
						)}
						{showB2bExemption && tax === 0 && (
							<p className="text-status-success mt-1 text-xs">{t("b2b.summaryExempt")}</p>
						)}
					</section>

					{checkout && (
						<footer className="border-border border-t px-4 py-1 lg:px-5 xl:px-6">
							{locked ? (
								<span
									data-testid="summary-cart-link-locked"
									aria-disabled="true"
									className="text-text-tertiary inline-flex min-h-11 items-center gap-2 text-sm font-semibold"
								>
									<ArrowLeft className="size-4" aria-hidden />
									{tCart("viewCart")}
								</span>
							) : (
								<Link
									href={marketHref(checkout.channel.slug, "/cart")}
									className="text-brand hover:text-brand-strong inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline-offset-4 hover:underline"
								>
									<ArrowLeft className="size-4" aria-hidden />
									{tCart("viewCart")}
								</Link>
							)}
						</footer>
					)}
				</div>
			</div>
		</article>
	);
};
