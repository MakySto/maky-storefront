"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ShieldCheck, ShoppingBag } from "lucide-react";
import { useTranslations } from "next-intl";
import { type CheckoutFindQuery } from "@/gql/graphql";
import { pushEcommerceEvent } from "@/lib/analytics/ecommerce";
import { cartPayload } from "@/lib/analytics/items";
import type { CartSummary } from "@/lib/cart-summary";
import { marketHref } from "@/lib/channel-map";
import { checkoutLineDisplay } from "@/lib/checkout-line-display";
import { useLocale } from "@/providers/locale-provider";
import { CheckoutLink } from "./checkout-link";
import {
	Sheet,
	SheetCloseButton,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@/ui/components/ui/sheet";
import type { CartLineFitment } from "@/ui/components/fitment/cart-line-fitment";
import { productPhotos } from "@/lib/product-photos";
import { useCart } from "./cart-context";
import { CartNotice } from "./cart-notice";
import { CartProduct, CartProductPhoto } from "./cart-product";
import { CartTotals } from "./cart-totals";

type Checkout = NonNullable<CheckoutFindQuery["checkout"]>;
type TaxedMoney = Checkout["totalPrice"];

type CartDrawerProps = {
	checkoutId: string | null;
	lines: Checkout["lines"];
	totalPrice: TaxedMoney | null;
	subtotalPrice: TaxedMoney | null;
	shippingPrice: TaxedMoney | null;
	/** Absent: the figures as Saleor sent them. */
	summary?: CartSummary | null;
	channel: string;
	/** Each product's fit with the saved car, by Saleor variant id. */
	fitments?: Readonly<Record<string, CartLineFitment>>;
	loadFailed?: boolean;
};

export function CartDrawer({
	checkoutId,
	lines,
	totalPrice,
	subtotalPrice,
	shippingPrice,
	summary = null,
	channel,
	fitments = {},
	loadFailed = false,
}: CartDrawerProps) {
	const t = useTranslations("cart");
	const tCheckout = useTranslations("checkout.common");
	const tCommon = useTranslations("common");
	const { locale, fallbackCurrency } = useLocale();
	const { isOpen, closeCart } = useCart();
	const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0);
	const cartCurrency = totalPrice?.gross.currency ?? null;
	const currency = cartCurrency ?? fallbackCurrency;
	const subtotal = subtotalPrice?.gross ?? { amount: 0, currency };

	// Each opening (including a confirmed add), not a change of quantity on an already open drawer.
	useEffect(() => {
		if (isOpen && !loadFailed) pushEcommerceEvent("view_cart", cartPayload(lines, cartCurrency));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [isOpen]);

	return (
		<Sheet open={isOpen} onOpenChange={(open) => !open && closeCart()}>
			<SheetContent
				side="right"
				className="bg-surface-primary flex h-dvh flex-col gap-0 overflow-y-auto overscroll-contain p-0 sm:max-w-lg"
			>
				<SheetHeader className="border-border-default bg-surface-card sticky top-0 z-10 shrink-0 justify-between border-b px-4 py-3 sm:px-6 sm:py-4">
					<div className="flex min-w-0 items-center gap-3">
						<ShoppingBag className="text-brand size-6 shrink-0" strokeWidth={1.8} aria-hidden />
						<div className="min-w-0 [overflow-wrap:anywhere]">
							<SheetTitle className="text-xl leading-tight font-extrabold tracking-tight sm:text-2xl">
								{t("yourCart")}
							</SheetTitle>
							<SheetDescription className="text-text-secondary mt-0.5 text-[0.8125rem]" aria-live="polite">
								{loadFailed ? tCommon("error") : t("items", { count: itemCount })}
							</SheetDescription>
						</div>
					</div>
					<SheetCloseButton
						className="bg-surface-muted grid size-11 shrink-0 place-items-center rounded-full opacity-100"
						label={tCommon("close")}
					/>
				</SheetHeader>

				{/* In a landscape phone or with zoom the entire sheet can scroll, including the actions. */}
				<div className="grow px-4 py-4 sm:px-6 [@media(min-height:42rem)]:overflow-y-auto">
					{loadFailed ? (
						<CartNotice
							failed
							channel={channel}
							message={t("loadFailed")}
							retry={tCommon("retry")}
							onRetry={() => window.location.reload()}
						/>
					) : lines.length === 0 ? (
						<CartNotice
							failed={false}
							channel={channel}
							title={t("emptyCart")}
							message={t("emptyCartHint")}
							start={t("startShopping")}
							onNavigate={closeCart}
						/>
					) : checkoutId ? (
						<ul role="list" className="border-border-default bg-surface-card rounded-md border px-4">
							{lines.map((line, index) => {
								const display = checkoutLineDisplay(line);
								return (
									<CartProduct
										key={line.id}
										line={line}
										display={display}
										channel={channel}
										checkoutId={checkoutId}
										locale={locale}
										currency={cartCurrency}
										shownTotal={summary?.lineTotals?.[index] ?? line.totalPrice.gross.amount}
										fitment={fitments[line.variant.id]}
										onNavigate={closeCart}
									>
										<CartProductPhoto
											src={productPhotos(line.variant.product.media)[0]?.url}
											alt={display.name}
											sizes="88px"
										/>
									</CartProduct>
								);
							})}
						</ul>
					) : null}
				</div>

				{!loadFailed && lines.length > 0 && (
					<div className="border-border-default bg-surface-card shrink-0 border-t px-4 pt-5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-6">
						<CartTotals
							surface="drawer"
							locale={locale}
							summary={summary}
							subtotal={subtotal}
							shipping={shippingPrice?.gross ?? { amount: 0, currency }}
							total={totalPrice?.gross ?? { amount: summary?.subtotal ?? subtotal.amount, currency }}
						/>
						<CheckoutLink checkoutId={checkoutId} closeCart={closeCart} />
						<div className="mt-2 grid grid-cols-2 items-stretch gap-2 text-center text-sm font-semibold [overflow-wrap:anywhere]">
							<Link
								href={marketHref(channel, "/cart")}
								onClick={closeCart}
								className="bg-surface-primary text-text-link hover:bg-surface-muted inline-flex min-h-11 items-center justify-center rounded-sm p-2 transition-colors"
							>
								{t("viewCart")}
							</Link>
							<button
								type="button"
								onClick={closeCart}
								className="text-text-secondary hover:text-text-primary min-h-11 rounded-sm p-2 underline-offset-4 hover:underline"
							>
								{t("continueShopping")}
							</button>
						</div>
						<p className="text-text-secondary mt-3 flex items-center justify-center gap-2 text-[0.8125rem]">
							<ShieldCheck className="text-cta size-4 shrink-0" aria-hidden />
							{tCheckout("securePurchase")}
						</p>
					</div>
				)}
			</SheetContent>
		</Sheet>
	);
}
