import { Suspense } from "react";
import { type Metadata } from "next";
import { ArrowLeft, RotateCcw, ShieldCheck, ShoppingBag, Truck } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { type CheckoutFindQuery } from "@/gql/graphql";
import { CheckoutLink } from "./checkout-link";
import * as Checkout from "@/lib/checkout";
import { TyreChoiceLine } from "@/ui/components/cart/tyre-choice-line";
import { checkoutLineDisplay } from "@/lib/checkout-line-display";
import { getLocaleFromChannel, formatPrice } from "@/config/locale";
import { compareAtLineTotal } from "@/lib/pricing";
import { getHrefForVariant } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { cartLineAnalytics, cartPayload } from "@/lib/analytics/items";
import { DataLayerEvent } from "@/ui/components/data-layer-event";
import { CartLineActions } from "@/ui/components/cart/cart-line-actions";
import { CartPromoCode } from "@/ui/components/cart/cart-promo-code";
import { appliedPromoCodes } from "@/checkout/lib/promo-code";
import { summaryAmounts } from "@/checkout/lib/summary-amounts";
import { customerVariantName, getVariantDetails } from "@/ui/components/cart/variant-details";
import { CartLineFit } from "@/ui/components/cart/cart-line-fit";
import { cartLineFitments, type CartLineFitment } from "@/ui/components/fitment/cart-line-fitment";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";

type CheckoutData = NonNullable<CheckoutFindQuery["checkout"]>;
type CartLine = CheckoutData["lines"][number];

export async function generateMetadata(props: { params: Promise<{ channel: string }> }): Promise<Metadata> {
	const { channel } = await props.params;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "cart" });

	return {
		title: t("yourCart"),
		robots: { index: false, follow: true },
	};
}

export default async function Page(props: { params: Promise<{ channel: string }> }) {
	const { channel } = await props.params;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "cart" });

	return (
		<div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
			<h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("yourCart")}</h1>
			<Suspense fallback={<CartSkeleton />}>
				<CartContent channel={channel} />
			</Suspense>
		</div>
	);
}

/**
 * The line's price. `shownTotal` is what the summary's rows are built from (`summary-amounts`): with a discount
 * code on the goods it is the line at its own price, and the code has a row of its own under the lines.
 */
function CartLinePrice({ line, locale, shownTotal }: { line: CartLine; locale: string; shownTotal: number }) {
	const compareAt = compareAtLineTotal({
		price: line.variant.pricing?.price?.gross.amount,
		priceUndiscounted: line.variant.pricing?.priceUndiscounted?.gross.amount,
		currency: line.variant.pricing?.priceUndiscounted?.gross.currency,
		quantity: line.quantity,
	});

	return (
		<div className="shrink-0 text-right">
			{compareAt ? (
				<p className="text-muted-foreground text-xs line-through">
					{formatPrice(compareAt.amount, compareAt.currency, locale)}
				</p>
			) : null}
			<p className="font-semibold tabular-nums">
				{formatPrice(shownTotal, line.totalPrice.gross.currency, locale)}
			</p>
		</div>
	);
}

async function CartItem({
	line,
	checkoutId,
	channel,
	locale,
	fitment,
	shownTotal,
}: {
	line: CartLine;
	checkoutId: string;
	channel: string;
	locale: string;
	fitment?: CartLineFitment;
	shownTotal: number;
}) {
	const t = await getTranslations({ locale, namespace: "cart" });
	const details = getVariantDetails(line.variant);
	// The market's own name for the product, not Saleor's Slovak base row.
	const display = checkoutLineDisplay(line);

	return (
		<li className="border-border bg-card rounded-xl border p-4 shadow-xs sm:p-5">
			<div className="flex gap-4 sm:gap-5">
				<LinkWithChannel
					href={getHrefForVariant({
						productSlug: display.slug,
						variantId: line.variant.id,
					})}
					aria-label={display.name}
					className="border-border bg-background relative h-28 w-28 shrink-0 overflow-hidden rounded-xl border sm:h-36 sm:w-36"
				>
					{line.variant.product.thumbnail?.url ? (
						<ResilientProductImage
							src={line.variant.product.thumbnail.url}
							alt={line.variant.product.thumbnail.alt?.trim() || display.name}
							fill
							sizes="(min-width: 640px) 144px, 112px"
							className="object-contain p-2"
						/>
					) : null}
				</LinkWithChannel>

				<div className="flex min-w-0 flex-1 flex-col">
					<div className="flex items-start justify-between gap-4">
						<div className="min-w-0">
							<LinkWithChannel
								href={getHrefForVariant({
									productSlug: display.slug,
									variantId: line.variant.id,
								})}
								className="line-clamp-2 leading-6 font-semibold hover:underline"
							>
								{display.name}
							</LinkWithChannel>
							{display.categoryName ? (
								<p className="text-muted-foreground mt-1 text-sm">{display.categoryName}</p>
							) : null}
							{details.length > 0 ? (
								<p className="text-muted-foreground mt-1 line-clamp-2 text-sm break-words">
									{details
										.map((detail) => t("variantAttribute", { name: detail.name, value: detail.value }))
										.join(" · ")}
								</p>
							) : customerVariantName(line.variant) ? (
								<p className="text-muted-foreground mt-1 line-clamp-2 text-sm break-all">
									{t("variantLabel", { variant: customerVariantName(line.variant) ?? "" })}
								</p>
							) : null}
							<TyreChoiceLine metadata={line.metadata} className="mt-1.5 text-sm" />
							{fitment ? <CartLineFit fitment={fitment} className="mt-2" /> : null}
						</div>
						<div className="hidden sm:block">
							<CartLinePrice line={line} locale={locale} shownTotal={shownTotal} />
						</div>
					</div>
				</div>
			</div>
			<div className="mt-4 flex flex-wrap items-end justify-between gap-3">
				<CartLineActions
					channel={channel}
					checkoutId={checkoutId}
					lineId={line.id}
					productName={display.name}
					quantity={line.quantity}
					trackInventory={line.variant.trackInventory}
					quantityAvailable={line.variant.quantityAvailable}
					quantityLimitPerCustomer={line.variant.quantityLimitPerCustomer}
					analytics={cartLineAnalytics(line, line.totalPrice.gross.currency)}
				/>
				<div className="sm:hidden">
					<CartLinePrice line={line} locale={locale} shownTotal={shownTotal} />
				</div>
			</div>
		</li>
	);
}

async function CartContent({ channel }: { channel: string }) {
	const locale = getLocaleFromChannel(channel);
	const t = await getTranslations({ locale, namespace: "cart" });
	const tCheckout = await getTranslations({ locale, namespace: "checkout.common" });
	const tSummary = await getTranslations({ locale, namespace: "checkout.summary" });
	const checkoutId = await Checkout.getIdFromCookies(channel);
	const lookup = await Checkout.lookup(checkoutId, { locale });

	if (lookup.status === "upstream-error") {
		return (
			<div className="border-border bg-card mt-10 flex min-h-72 flex-col items-center justify-center rounded-2xl border px-6 text-center">
				<div className="bg-secondary mb-4 flex h-16 w-16 items-center justify-center rounded-full">
					<RotateCcw className="text-muted-foreground h-7 w-7" aria-hidden />
				</div>
				<p role="status" className="text-muted-foreground max-w-md text-sm">
					{t("loadFailed")}
				</p>
			</div>
		);
	}

	const checkout = lookup.status === "found" ? lookup.checkout : null;
	if (!checkout || checkout.lines.length === 0) {
		return (
			<div className="border-border bg-card mt-10 flex min-h-80 flex-col items-center justify-center rounded-2xl border px-6 text-center">
				<div className="bg-secondary mb-5 flex h-20 w-20 items-center justify-center rounded-full">
					<ShoppingBag className="text-muted-foreground h-9 w-9" aria-hidden />
				</div>
				<h2 className="text-xl font-semibold">{t("emptyCart")}</h2>
				<p className="text-muted-foreground mt-2 mb-7 max-w-sm text-sm">{t("emptyCartHint")}</p>
				<LinkWithChannel
					href="/products"
					className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-12 items-center rounded-md px-6 font-semibold transition-colors"
				>
					{t("startShopping")}
				</LinkWithChannel>
			</div>
		);
	}

	const itemCount = checkout.lines.reduce((sum, line) => sum + line.quantity, 0);
	// Each line's fit with the saved car — see `cartLineFitments`.
	const fitments = await cartLineFitments(
		channel,
		checkout.lines.map((line) => ({ productId: line.variant.product.id, variantId: line.variant.id })),
	);
	const currency = checkout.totalPrice.gross.currency;
	const shipping = checkout.shippingPrice.gross.amount;
	const promo = appliedPromoCodes(checkout);
	// A discount code is shown as a row of its own and the lines keep their prices; a gift card has its row too
	// (`summary-amounts`). The figures above the total always add up to it.
	const amounts = summaryAmounts({
		subtotal: checkout.subtotalPrice.gross.amount,
		shipping,
		total: checkout.totalPrice.gross.amount,
		discount: checkout.discount?.amount ?? 0,
		hasGiftCard: promo.giftCards.length > 0,
		lines: checkout.lines.map((line) => {
			const unit = line.variant.pricing?.price?.gross.amount;
			return {
				total: line.totalPrice.gross.amount,
				listTotal: typeof unit === "number" ? Math.round(unit * line.quantity * 100) / 100 : null,
			};
		}),
	});

	return (
		<div className="mt-3">
			{/* The `view_cart` event (`lib/analytics/ecommerce.ts`), once per visit of this page: a quantity changed on it
			    re-renders it with the same key and sends its own `add_to_cart` or `remove_from_cart` instead. */}
			<DataLayerEvent
				event="view_cart"
				eventKey={checkout.id}
				payload={cartPayload(checkout.lines, currency)}
			/>
			<p className="text-muted-foreground text-sm">{t("items", { count: itemCount })}</p>
			<div className="mt-7 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
				<div>
					<ul data-testid="CartProductList" role="list" className="space-y-4">
						{checkout.lines.map((line, index) => (
							<CartItem
								key={line.id}
								line={line}
								shownTotal={amounts.lineTotals?.[index] ?? line.totalPrice.gross.amount}
								checkoutId={checkoutId}
								channel={channel}
								locale={locale}
								fitment={fitments[line.variant.id]}
							/>
						))}
					</ul>
					<LinkWithChannel
						href="/products"
						className="text-muted-foreground hover:text-foreground mt-6 inline-flex h-11 items-center gap-2 text-sm font-medium"
					>
						<ArrowLeft className="h-4 w-4" aria-hidden />
						{t("continueShopping")}
					</LinkWithChannel>
				</div>

				<aside className="border-border bg-card rounded-2xl border p-5 shadow-xs lg:sticky lg:top-28 lg:p-6">
					<h2 className="text-xl font-semibold">{t("total")}</h2>
					<div className="mt-5 space-y-3 text-sm">
						<div className="flex items-center justify-between gap-4">
							<span className="text-muted-foreground">{t("subtotal")}</span>
							<span className="tabular-nums">
								{formatPrice(amounts.subtotal, checkout.subtotalPrice.gross.currency, locale)}
							</span>
						</div>
						<div className="flex items-start justify-between gap-4">
							<span className="text-muted-foreground flex items-center gap-2">
								<Truck className="h-4 w-4" aria-hidden />
								{t("shipping")}
							</span>
							<span className="max-w-44 text-right" title={t("shippingNextStepNote")}>
								{shipping > 0
									? formatPrice(shipping, checkout.shippingPrice.gross.currency, locale)
									: t("shippingAtCheckout")}
							</span>
						</div>
						{amounts.discount > 0 ? (
							<div
								className="text-status-success flex items-center justify-between gap-4"
								data-testid="cart-discount"
							>
								<span className="min-w-0 break-words">
									{checkout.voucherCode
										? tSummary("discountCode", { code: checkout.voucherCode })
										: tSummary("discount")}
								</span>
								<span className="shrink-0 tabular-nums">
									−{formatPrice(amounts.discount, currency, locale)}
								</span>
							</div>
						) : null}
						{amounts.giftCard > 0 ? (
							<div
								className="text-status-success flex items-center justify-between gap-4"
								data-testid="cart-deduction"
							>
								<span>{tSummary("giftCard")}</span>
								<span className="shrink-0 tabular-nums">
									−{formatPrice(amounts.giftCard, currency, locale)}
								</span>
							</div>
						) : null}
						{/* Until a delivery is chosen the sum holds no shipping, and its label says so. */}
						<div className="border-border flex items-center justify-between gap-4 border-t pt-4 text-lg font-semibold">
							<span>{shipping > 0 ? t("total") : t("totalWithoutShipping")}</span>
							<span className="tabular-nums">
								{formatPrice(checkout.totalPrice.gross.amount, currency, locale)}
							</span>
						</div>
					</div>
					<CartPromoCode
						channel={channel}
						checkoutId={checkoutId}
						locale={locale}
						applied={promo}
						className="border-border mt-5 border-t pt-5"
					/>
					<CheckoutLink checkoutId={checkoutId} className="mt-6 w-full" />
					<p className="text-muted-foreground mt-4 flex items-center justify-center gap-2 text-xs">
						<ShieldCheck className="h-4 w-4" aria-hidden />
						{tCheckout("securePurchase")}
					</p>
				</aside>
			</div>
		</div>
	);
}

function CartSkeleton() {
	return (
		<div className="mt-10 animate-pulse lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-8">
			<div className="space-y-4">
				{[1, 2].map((item) => (
					<div key={item} className="border-border bg-card flex rounded-xl border p-4 sm:p-5">
						<div className="bg-secondary h-28 w-28 shrink-0 rounded-xl sm:h-36 sm:w-36" />
						<div className="flex-1 p-4">
							<div className="bg-secondary h-5 w-2/3 rounded" />
							<div className="bg-secondary mt-3 h-4 w-1/3 rounded" />
							<div className="bg-secondary mt-8 h-11 w-40 rounded" />
						</div>
					</div>
				))}
			</div>
			<div className="border-border bg-card mt-8 h-72 rounded-2xl border lg:mt-0" />
		</div>
	);
}
