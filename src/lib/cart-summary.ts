/**
 * The rows of the cart as the cart page and the cart drawer both show them: the goods, a discount code and a gift
 * card each as a row of its own, and what each line shows (`checkout/lib/summary-amounts`).
 *
 * One function for both, because they are two views of one cart. Until 2026-12-14 the drawer showed Saleor's
 * figures as sent: with a code on the cart its lines and its subtotal were already lower, no row said why, and
 * with a gift card the total was simply lower than the rows above it added up to.
 */
import { appliedPromoCodes, type PromoCheckoutLike } from "@/checkout/lib/promo-code";
import { summaryAmounts, type SummaryAmounts } from "@/checkout/lib/summary-amounts";

type Gross = { gross: { amount: number } };

/**
 * What the cart can say about delivery. The price alone cannot tell: 0 is the price of a delivery that has not
 * been chosen, of a chosen delivery that costs nothing (personal pick-up) and of goods that are not shipped.
 */
export type CartShippingState = "pending" | "chosen" | "notRequired";

export type CartSummaryCheckout = PromoCheckoutLike & {
	subtotalPrice: Gross;
	shippingPrice: Gross;
	totalPrice: Gross;
	/** Absent from a caller that does not ask Saleor for them: the price then decides, as before. */
	isShippingRequired?: boolean | null;
	deliveryMethod?: object | null;
	lines: ReadonlyArray<{
		quantity: number;
		totalPrice: Gross;
		variant: { pricing?: { price?: Gross | null } | null };
	}>;
};

/** What the drawer is given: the figures, and the code to name the discount by. Plain data, it crosses to the client. */
export type CartSummary = Pick<
	SummaryAmounts,
	"subtotal" | "discount" | "giftCard" | "appliedDiscount" | "lineTotals"
> & {
	voucherCode: string | null;
	shippingState: CartShippingState;
};

/** The same rule as the checkout's own summary (`order-summary.tsx`): a chosen delivery is chosen at any price. */
export function cartShippingState(
	checkout: Pick<CartSummaryCheckout, "isShippingRequired" | "deliveryMethod" | "shippingPrice">,
): CartShippingState {
	if (checkout.isShippingRequired === false) return "notRequired";
	if (checkout.deliveryMethod || checkout.shippingPrice.gross.amount > 0) return "chosen";
	return "pending";
}

export function cartSummaryAmounts(checkout: CartSummaryCheckout): SummaryAmounts {
	return summaryAmounts({
		subtotal: checkout.subtotalPrice.gross.amount,
		shipping: checkout.shippingPrice.gross.amount,
		total: checkout.totalPrice.gross.amount,
		discount: checkout.discount?.amount ?? 0,
		hasGiftCard: appliedPromoCodes(checkout).giftCards.length > 0,
		lines: checkout.lines.map((line) => {
			const unit = line.variant.pricing?.price?.gross.amount;
			return {
				total: line.totalPrice.gross.amount,
				listTotal: typeof unit === "number" ? Math.round(unit * line.quantity * 100) / 100 : null,
			};
		}),
	});
}

export function cartSummary(checkout: CartSummaryCheckout): CartSummary {
	const { subtotal, discount, giftCard, appliedDiscount, lineTotals } = cartSummaryAmounts(checkout);
	return {
		subtotal,
		discount,
		giftCard,
		appliedDiscount,
		lineTotals,
		voucherCode: checkout.voucherCode?.trim() || null,
		shippingState: cartShippingState(checkout),
	};
}
