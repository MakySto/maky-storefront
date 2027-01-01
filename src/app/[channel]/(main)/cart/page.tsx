import { Suspense } from "react";
import { type Metadata } from "next";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { CheckoutLink } from "@/ui/components/cart/checkout-link";
import * as Checkout from "@/lib/checkout";
import { checkoutLineDisplay } from "@/lib/checkout-line-display";
import { getLocaleFromChannel } from "@/config/locale";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { cartPayload } from "@/lib/analytics/items";
import { DataLayerEvent } from "@/ui/components/data-layer-event";
import { CartNotice } from "@/ui/components/cart/cart-notice";
import { CartProduct, CartProductPhoto } from "@/ui/components/cart/cart-product";
import { CartPromoCode } from "@/ui/components/cart/cart-promo-code";
import { CartTotals } from "@/ui/components/cart/cart-totals";
import { appliedPromoCodes } from "@/checkout/lib/promo-code";
import { cartSummary } from "@/lib/cart-summary";
import { productPhotos } from "@/lib/product-photos";
import { cartLineFitments } from "@/ui/components/fitment/cart-line-fitment";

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
		<div className="text-text-primary mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
			<div className="relative isolate">
				<div
					aria-hidden
					className="art-mountains bg-brand/60 pointer-events-none absolute -inset-y-4 right-0 -z-10 w-1/3 sm:-inset-y-7 lg:w-96"
				/>
				<h1 className="before:bg-brand flex max-w-[65%] items-center gap-3 text-[1.75rem] leading-tight font-extrabold tracking-[-0.035em] before:h-0.5 before:w-6 before:shrink-0 sm:gap-4 sm:text-4xl sm:before:w-9">
					{t("yourCart")}
				</h1>
			</div>
			<Suspense fallback={<CartSkeleton />}>
				<CartContent channel={channel} />
			</Suspense>
		</div>
	);
}

const GRID = "mt-5 grid items-start gap-4 sm:mt-7 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-x-6 xl:gap-x-8";

async function CartContent({ channel }: { channel: string }) {
	const locale = getLocaleFromChannel(channel);
	const [t, tCheckout, checkoutId] = await Promise.all([
		getTranslations({ locale, namespace: "cart" }),
		getTranslations({ locale, namespace: "checkout.common" }),
		Checkout.getIdFromCookies(channel),
	]);
	const lookup = await Checkout.lookup(checkoutId, { locale });
	const checkout = lookup.status === "found" ? lookup.checkout : null;

	if (!checkout || checkout.lines.length === 0) {
		const tCommon = await getTranslations({ locale, namespace: "common" });
		return (
			<div className="border-border-default bg-surface-card mt-6 rounded-md border">
				{lookup.status === "upstream-error" ? (
					<CartNotice failed channel={channel} message={t("loadFailed")} retry={tCommon("retry")} />
				) : (
					<CartNotice
						failed={false}
						channel={channel}
						title={t("emptyCart")}
						message={t("emptyCartHint")}
						start={t("startShopping")}
					/>
				)}
			</div>
		);
	}

	const itemCount = checkout.lines.reduce((sum, line) => sum + line.quantity, 0);
	const fitments = await cartLineFitments(
		channel,
		checkout.lines.map((line) => ({ productId: line.variant.product.id, variantId: line.variant.id })),
	);
	const currency = checkout.totalPrice.gross.currency;
	const summary = cartSummary(checkout);

	return (
		<div
			className={`${GRID} group/cart @container/cart max-md:flex max-md:flex-col max-md:items-stretch max-md:[&_:is(button,input,a)]:scroll-mb-32`}
		>
			{/* Once per visit. A quantity change sends its own add or remove event instead. */}
			<DataLayerEvent
				event="view_cart"
				eventKey={checkout.id}
				payload={cartPayload(checkout.lines, currency)}
			/>
			<div className="min-w-0">
				<div className="border-border-default bg-surface-card rounded-md border px-4 sm:px-6">
					<p
						className="border-border-subtle text-text-secondary border-b py-3 text-sm font-medium"
						aria-live="polite"
					>
						{t("items", { count: itemCount })}
					</p>
					<ul data-testid="CartProductList" role="list">
						{checkout.lines.map((line, index) => {
							const display = checkoutLineDisplay(line);
							return (
								<CartProduct
									key={line.id}
									line={line}
									display={display}
									channel={channel}
									checkoutId={checkoutId}
									locale={locale}
									currency={currency}
									shownTotal={summary.lineTotals?.[index] ?? line.totalPrice.gross.amount}
									fitment={fitments[line.variant.id]}
								>
									<CartProductPhoto
										src={productPhotos(line.variant.product.media)[0]?.url}
										alt={display.name}
										sizes="(min-width: 640px) 144px, 88px"
									/>
								</CartProduct>
							);
						})}
					</ul>
				</div>
				<CartPromoCode
					channel={channel}
					checkoutId={checkoutId}
					locale={locale}
					applied={appliedPromoCodes(checkout)}
					className="border-border-default bg-surface-card [&>button>svg]:text-brand mt-3 rounded-sm border px-4 py-1.5 sm:px-6 [&:has(ul,input)]:py-4 [&>button]:min-h-11 [&>button]:w-full [&>button]:no-underline [&>button:hover]:underline"
				/>
			</div>
			<aside className="border-border-default bg-surface-card min-w-0 rounded-md border p-6 shadow-sm max-md:contents lg:sticky lg:top-[calc(var(--header-offset)+1.25rem)] lg:row-span-2">
				<CartTotals
					surface="cart"
					checkoutAction={<CheckoutLink checkoutId={checkoutId} />}
					locale={locale}
					summary={summary}
					subtotal={checkout.subtotalPrice.gross}
					shipping={checkout.shippingPrice.gross}
					total={checkout.totalPrice.gross}
				/>
				<p className="text-text-secondary flex items-center justify-center gap-2 text-[0.8125rem] md:mt-3">
					<ShieldCheck className="text-cta size-4 shrink-0" aria-hidden />
					{tCheckout("securePurchase")}
				</p>
			</aside>
			<LinkWithChannel
				href="/products"
				className="text-text-link hover:text-text-link-hover inline-flex min-h-11 items-center gap-2 justify-self-center text-sm font-semibold underline-offset-4 hover:underline max-md:self-center lg:justify-self-start"
			>
				<ArrowLeft className="size-4 shrink-0" aria-hidden />
				{t("continueShopping")}
			</LinkWithChannel>
		</div>
	);
}

function CartSkeleton() {
	return (
		<div className={GRID} aria-hidden>
			<div className="border-border-default bg-surface-card rounded-md border p-4 motion-safe:animate-pulse sm:p-6">
				<div className="bg-surface-muted mb-5 h-4 w-20 rounded-xs" />
				<div className="flex gap-4">
					<div className="bg-surface-muted size-22 shrink-0 rounded-sm sm:size-36" />
					<div className="flex-1 py-2">
						<div className="bg-surface-muted h-5 w-2/3 rounded-xs" />
						<div className="bg-surface-muted mt-3 h-4 w-full rounded-xs" />
						<div className="bg-surface-muted mt-5 h-11 w-2/3 rounded-sm" />
					</div>
				</div>
			</div>
			<div className="border-border-default bg-surface-card h-72 rounded-md border motion-safe:animate-pulse" />
		</div>
	);
}
