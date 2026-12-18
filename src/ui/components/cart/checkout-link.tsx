"use client";

import Link from "next/link";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCartChange } from "./cart-context";
import { buildCheckoutPath } from "@/session-bridge";

type Props = { checkoutId?: string | null; closeCart?: () => void };

export const CheckoutLink = ({ checkoutId, closeCart }: Props) => {
	const t = useTranslations("cart");
	const [changing] = useCartChange();
	const href = checkoutId ? buildCheckoutPath({ checkoutId }) : "/checkout";
	const className =
		"bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-cta group flex min-h-13 w-full min-w-0 items-center justify-center gap-3 rounded-sm px-4 py-3 text-center text-base leading-tight font-bold wrap-anywhere transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 " +
		(closeCart ? "mt-5" : "md:mt-5 max-md:gap-2 max-md:px-3 max-[26rem]:text-[0.9375rem]");
	if (changing) {
		return (
			<span role="link" aria-disabled="true" aria-busy="true" className={className + " opacity-70"}>
				{t("checkout")}
				<LoaderCircle className="size-5 shrink-0 motion-safe:animate-spin max-[24rem]:hidden" aria-hidden />
			</span>
		);
	}
	const label = (
		<>
			{t("checkout")}
			<ArrowRight
				className="size-5 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-1 max-[24rem]:hidden"
				aria-hidden
			/>
		</>
	);
	if (closeCart) {
		return (
			<Link href={href} onClick={closeCart} className={className}>
				{label}
			</Link>
		);
	}
	return (
		<a data-testid="CheckoutLink" href={href} className={className}>
			{label}
		</a>
	);
};
