"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { buildCheckoutPath } from "@/session-bridge";

type Props = { checkoutId?: string | null; closeCart?: () => void };

export const CheckoutLink = ({ checkoutId, closeCart }: Props) => {
	const t = useTranslations("cart");
	const href = checkoutId ? buildCheckoutPath({ checkoutId }) : "/checkout";
	const className =
		"bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-cta group mt-5 flex min-h-13 w-full items-center justify-center gap-3 rounded-sm px-4 py-3 text-center text-base font-bold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2";
	const label = (
		<>
			{t("checkout")}
			<ArrowRight
				className="size-5 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-1"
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
