"use client";

import { PromoCodeBox } from "@/checkout/components/promo-code/promo-code-box";
import type { AppliedPromoCodes } from "@/checkout/lib/promo-code";
import { applyCartPromoCode, removeCartPromoCode, type CartPromoCodeResult } from "./actions";
import { useCartChange } from "./cart-context";

/**
 * The discount code field of the cart page. The cart is a server render: the action invalidates it and the page
 * comes back with the new total, so nothing is kept here.
 */
export function CartPromoCode({
	channel,
	checkoutId,
	locale,
	applied,
	className,
}: {
	channel: string;
	checkoutId: string;
	locale: string;
	applied: AppliedPromoCodes;
	className?: string;
}) {
	const [changing, startChange] = useCartChange();
	// The promo box consumes the result for its inline message. The cart waits for the server render too.
	const change = (submit: () => Promise<CartPromoCodeResult>) =>
		new Promise<CartPromoCodeResult>((resolve, reject) => {
			startChange(async () => {
				try {
					resolve(await submit());
				} catch (error) {
					reject(error);
				}
			});
		});

	return (
		<PromoCodeBox
			disabled={changing}
			className={className}
			applied={applied}
			locale={locale}
			onApply={(promoCode) => change(() => applyCartPromoCode(channel, checkoutId, promoCode))}
			onRemove={(removal) => change(() => removeCartPromoCode(channel, checkoutId, removal))}
		/>
	);
}
