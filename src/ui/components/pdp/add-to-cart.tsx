"use client";

import { type ReactNode } from "react";
import Link from "next/link";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";
import { Button } from "@/ui/components/ui/button";
import { QuantityStepper } from "@/ui/components/ui/quantity-stepper";
import { cn } from "@/lib/utils";
import { GateIcon, gateButtonKey, gateButtonLook, HELD_BACK_LABEL, useTyreSizeGate } from "./tyre-fit-box";

interface AddToCartProps {
	price: string;
	/** The availability line, rendered on the server (it needs the market's own labels). */
	availability?: ReactNode;
	compareAtPrice?: string | null;
	/**
	 * Saleor's price without VAT, formatted, where the page states it for information (EU markets, every product,
	 * `lib/informative-net-price.ts`). Printed under the gross price; never instead of it.
	 */
	netPrice?: string | null;
	discountPercent?: number | null;
	disabled?: boolean;
	disabledReason?: "no-selection" | "out-of-stock" | "unavailable";
	/** Saleor-capped availability ceiling; undefined when unknown. */
	maxQuantity?: number;
	/**
	 * Where "request a quote" goes (`lib/contact/quote-request`). Used when the product cannot be ordered in
	 * this market (`disabledReason` "unavailable"): the buy row, which could only ever be disabled, gives way
	 * to that one link. Without it that state shows the sentence alone.
	 */
	quoteHref?: string;
	/**
	 * The category asks for a quote INSTEAD of a price (`config/quote-only.ts`): in the unavailable state the
	 * price, its VAT line and the sentence are not shown, and the quote link stands alone. Ignored when the
	 * product can be ordered.
	 */
	quoteOnly?: boolean;
	/**
	 * What belongs between the price and the buy row (the snow chain's one-line answer about the shopper's tyres) and
	 * under the buy row (its quiet "I know the code" line). Rendered by the server, drawn here in place.
	 */
	beforeBuy?: ReactNode;
	afterBuy?: ReactNode;
}

function AddToCartButton({
	disabled,
	disabledReason,
}: {
	disabled?: boolean;
	disabledReason?: "no-selection" | "out-of-stock";
}) {
	const { pending } = useFormStatus();
	const t = useTranslations("product");
	const tCommon = useTranslations("common");
	const tTyre = useTranslations("tyreSize");
	// A snow chain or sock is added with the tyre size the customer told the shop. Until that choice is complete the
	// button says what the next step is (give the size, answer the question, go to the size that fits) and takes them
	// there instead of submitting a form the server would refuse.
	const gate = useTyreSizeGate();
	const holdBack = !disabled && gate !== null && !gate.complete ? gate : null;
	const look = gateButtonLook(holdBack);

	const getButtonText = () => {
		if (pending) return t("addingToCart");
		if (!disabled) return holdBack ? tTyre(gateButtonKey(holdBack)) : tCommon("addToCart");
		if (disabledReason === "out-of-stock") return tCommon("outOfStock");
		return t("selectOptions");
	};

	return (
		<Button
			type={holdBack ? "button" : "submit"}
			onClick={holdBack ? (event) => holdBack.take(event.currentTarget) : undefined}
			size="lg"
			disabled={disabled || pending}
			variant={look.variant}
			data-testid="buy-button"
			className={cn(
				"h-auto min-h-14 min-w-0 flex-1 rounded-sm px-1 text-[0.9375rem] leading-tight font-bold whitespace-normal shadow-sm transition-colors min-[341px]:px-2.5 sm:px-5 @min-[18rem]:text-base",
				!holdBack && "hover:bg-cta-hover",
				pending && "opacity-80",
				look.className,
			)}
		>
			<GateIcon
				gate={holdBack}
				className={cn("hidden size-5 shrink-0 @min-[19.5rem]:inline", pending && "scale-90")}
			/>
			<span className={holdBack && !pending ? HELD_BACK_LABEL : "text-balance [overflow-wrap:anywhere]"}>
				{getButtonText()}
			</span>
		</Button>
	);
}

export function AddToCart({
	price,
	availability,
	compareAtPrice,
	netPrice,
	discountPercent,
	disabled = false,
	disabledReason,
	maxQuantity,
	quoteHref,
	quoteOnly = false,
	beforeBuy,
	afterBuy,
}: AddToCartProps) {
	const t = useTranslations("product");
	const tCart = useTranslations("cart");
	// Not orderable in this market: a different page, not a disabled one. The sentence is said once, and the
	// buy row (a stepper and a button that can only be switched off) becomes the way to ask for a quote.
	const unavailable = disabledReason === "unavailable";
	const hidePrice = unavailable && quoteOnly && Boolean(quoteHref);

	return (
		<div className="@container flex min-w-0 flex-col gap-4 sm:gap-5">
			{/* Price. MAKY.STORE is VAT-registered and Saleor returns a gross
			    amount, so the displayed figure already includes VAT — label it
			    rather than leaving the customer to assume. A category that asks
			    for a quote instead (`quoteOnly`) shows neither the price nor the
			    sentence: the link below stands alone. */}
			{hidePrice ? null : (
				<div>
					{/* Short stock states share the price row. A longer lead time or a price range
					    wraps as a unit rather than squeezing either part into a narrow column. */}
					<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
						<div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1.5">
							<span
								className={cn(
									"text-[1.75rem] leading-none font-extrabold tracking-[-0.04em] [overflow-wrap:anywhere] tabular-nums @min-[17rem]:text-[2rem] @min-[24rem]:text-[2.5rem]",
									compareAtPrice ? "text-price-sale" : "text-price-current",
								)}
							>
								{price}
							</span>
							{compareAtPrice && (
								<>
									<s className="text-text-secondary text-lg tabular-nums">{compareAtPrice}</s>
									{discountPercent && (
										<span className="bg-price-sale-bg text-price-sale rounded-2xs px-2 py-1 text-sm font-bold">
											−{discountPercent} %
										</span>
									)}
								</>
							)}
						</div>
						{availability}
					</div>
					<div className="text-text-secondary mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[0.8125rem] sm:text-sm">
						<span>{t("priceWithVat")}</span>
						{netPrice && (
							<span className="border-border-default border-l pl-3 tabular-nums">
								{t("priceWithoutVat", { price: netPrice })}
							</span>
						)}
					</div>
					{unavailable ? (
						<p role="status" className="text-text-secondary mt-4 text-sm">
							{tCart("addUnavailable")}
						</p>
					) : null}
				</div>
			)}

			{unavailable ? (
				quoteHref ? (
					// The one action on this page, so it is the purchase colour (`bg-primary`, the green of the buy
					// button it stands in for, CLAUDE.md §4), never the brand copper. A link, not a button: it opens
					// the contact page.
					<Link
						href={quoteHref}
						className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring focus-visible:ring-offset-background inline-flex min-h-14 w-full items-center justify-center rounded-sm px-4 py-2 text-center text-base font-bold shadow-sm transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
					>
						{t("requestQuote")}
					</Link>
				) : null
			) : (
				<>
					{beforeBuy}
					{/* Buy row: quantity + CTA. The stepper writes name="quantity" into the
					   surrounding form, which both this button and the sticky bar submit. */}
					<div className="flex items-stretch gap-2 sm:gap-3">
						<QuantityStepper
							name="quantity"
							max={maxQuantity}
							disabled={disabled}
							size="large"
							className="bg-surface-primary h-auto min-h-14 rounded-sm [&_button]:h-full [&_button]:w-11 [&_input]:h-full [&_input]:w-8 [&_input]:text-base [&_input]:font-semibold sm:[&_input]:w-11"
						/>
						<AddToCartButton disabled={disabled} disabledReason={disabledReason} />
					</div>
					{afterBuy}
				</>
			)}
		</div>
	);
}
