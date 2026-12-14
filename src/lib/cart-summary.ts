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

export type CartSummaryCheckout = PromoCheckoutLike & {
	subtotalPrice: Gross;
	shippingPrice: Gross;
	totalPrice: Gross;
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
};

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
	};
}
