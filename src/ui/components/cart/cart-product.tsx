import Link from "next/link";
import type { ReactNode } from "react";
import { ImageOff } from "lucide-react";
import type { CheckoutFindQuery } from "@/gql/graphql";
import { formatPrice } from "@/config/locale";
import { cartLineAnalytics } from "@/lib/analytics/items";
import type { CheckoutLineDisplay } from "@/lib/checkout-line-display";
import { catalogueTitle } from "@/lib/listing/catalogue-title";
import { compareAtLineTotal } from "@/lib/pricing";
import { productHref } from "@/lib/product-url";
import type { CartLineFitment } from "@/ui/components/fitment/cart-line-fitment";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";
import { CartLineActions } from "./cart-line-actions";
import { CartLineFit } from "./cart-line-fit";
import { CartVariant } from "./cart-variant";
import { TyreChoiceLine } from "./tyre-choice-line";
import { customerVariantName, getVariantDetails } from "./variant-details";

type Line = NonNullable<CheckoutFindQuery["checkout"]>["lines"][number];

export function CartProductPhoto({ src, alt, sizes }: { src?: string; alt: string; sizes: string }) {
	return src ? (
		<ResilientProductImage
			src={src}
			alt={alt}
			fill
			sizes={sizes}
			className="object-contain p-2 mix-blend-multiply motion-safe:transition-transform motion-safe:group-hover:scale-105"
		/>
	) : (
		<ImageOff className="text-text-tertiary size-6" aria-hidden />
	);
}

/** The drawer stays compact on large screens too, so size each line by its own width. */
export function CartProduct({
	line,
	display,
	channel,
	locale,
	checkoutId,
	currency,
	shownTotal,
	fitment,
	onNavigate,
	children,
}: {
	line: Line;
	display: CheckoutLineDisplay;
	channel: string;
	locale: string;
	checkoutId: string;
	currency: string | null;
	/** Before a code if the code has its own row in the summary. */
	shownTotal: number;
	fitment?: CartLineFitment;
	onNavigate?: () => void;
	children: ReactNode;
}) {
	const href = productHref(channel, display.slug, line.variant.id);
	const { lead, detail } = catalogueTitle(display.name);
	const details = getVariantDetails(line.variant);
	const variantName = customerVariantName(line.variant);
	const compareAt = compareAtLineTotal({
		price: line.variant.pricing?.price?.gross.amount,
		priceUndiscounted: line.variant.pricing?.priceUndiscounted?.gross.amount,
		currency: line.variant.pricing?.priceUndiscounted?.gross.currency,
		quantity: line.quantity,
	});

	return (
		<li className="border-border-subtle @container border-b last:border-b-0">
			<div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-4 py-4 @lg:grid-cols-[9rem_minmax(0,1fr)] @lg:gap-x-5 @lg:py-6">
				<Link
					href={href}
					onClick={onNavigate}
					aria-label={display.name}
					tabIndex={-1}
					className="group bg-surface-primary relative grid aspect-square w-full place-items-center overflow-hidden rounded-sm @lg:row-span-2"
				>
					{children}
				</Link>
				<div className="min-w-0 [overflow-wrap:anywhere]">
					{display.categoryName ? (
						<p className="text-brand mb-1 text-xs leading-snug font-semibold @lg:text-[0.8125rem]">
							{display.categoryName}
						</p>
					) : null}
					<Link
						href={href}
						onClick={onNavigate}
						className="text-text-primary focus-visible:ring-ring block rounded-xs underline-offset-4 hover:underline focus-visible:ring-2"
					>
						<span className="block text-base leading-tight font-bold tracking-tight @lg:text-xl">{lead}</span>
						{detail && <span className="text-text-secondary mt-1 block text-sm leading-snug">{detail}</span>}
					</Link>
					<CartVariant details={details} name={variantName} />
					<TyreChoiceLine metadata={line.metadata} className="mt-1.5 text-sm" />
					{fitment && <CartLineFit fitment={fitment} className="mt-2" onNavigate={onNavigate} />}
				</div>
				<div className="col-span-full flex min-w-0 flex-wrap items-center justify-between gap-2 self-end @lg:col-start-2">
					<CartLineActions
						channel={channel}
						checkoutId={checkoutId}
						lineId={line.id}
						productName={display.name}
						quantity={line.quantity}
						trackInventory={line.variant.trackInventory}
						quantityAvailable={line.variant.quantityAvailable}
						quantityLimitPerCustomer={line.variant.quantityLimitPerCustomer}
						analytics={cartLineAnalytics(line, currency)}
					/>
					<div className="ml-auto text-right tabular-nums">
						{compareAt && (
							<p className="text-text-secondary text-xs line-through">
								{formatPrice(compareAt.amount, compareAt.currency, locale)}
							</p>
						)}
						<p className="text-text-primary text-lg leading-tight font-bold tracking-tight @lg:text-xl">
							{formatPrice(shownTotal, line.totalPrice.gross.currency, locale)}
						</p>
					</div>
				</div>
			</div>
		</li>
	);
}
