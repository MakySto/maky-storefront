import type { ServerOrder } from "@/checkout/lib/checkout-types";
import { isCodDelivery } from "@/checkout/lib/cod";

type ReceiptPayment =
	| { kind: "paid" | "nothingDue" | "refunded" | "partiallyRefunded" | "pending" | "failed" | "partial" }
	| { kind: "cod"; due: ServerOrder["totalBalance"] };

/** Read the order alone. A completed checkout or a card authorization does not prove a charge. */
export function receiptPayment(order: ServerOrder): ReceiptPayment {
	const { paymentStatus, isPaid, chargeStatus, authorizeStatus, total, totalBalance } = order;
	if (paymentStatus === "FULLY_REFUNDED") return { kind: "refunded" };
	if (paymentStatus === "PARTIALLY_REFUNDED") return { kind: "partiallyRefunded" };
	if (total.gross.amount === 0) return { kind: "nothingDue" };
	if (
		isPaid &&
		(chargeStatus === "FULL" || chargeStatus === "OVERCHARGED" || paymentStatus === "FULLY_CHARGED")
	) {
		return { kind: "paid" };
	}

	if (isCodDelivery(order.deliveryMethod)) {
		// Saleor returns paid minus total. A positive balance is a credit, never cash for the courier.
		const due = -totalBalance.amount;
		const validBalance =
			totalBalance.currency === total.gross.currency && due > 0 && due <= total.gross.amount;
		const coveredOrPending =
			isPaid ||
			paymentStatus === "PENDING" ||
			paymentStatus === "FULLY_CHARGED" ||
			authorizeStatus === "FULL";
		const unpaid =
			chargeStatus === "NONE" && authorizeStatus === "NONE" && paymentStatus !== "PARTIALLY_CHARGED";
		const partlyPaid = chargeStatus === "PARTIAL" && due < total.gross.amount;
		if (validBalance && !coveredOrPending && (unpaid || partlyPaid)) {
			return { kind: "cod", due: { currency: totalBalance.currency, amount: due } };
		}
		return { kind: "pending" };
	}

	if (chargeStatus === "PARTIAL" || paymentStatus === "PARTIALLY_CHARGED") return { kind: "partial" };
	if (
		!isPaid &&
		chargeStatus === "NONE" &&
		authorizeStatus === "NONE" &&
		(paymentStatus === "REFUSED" || paymentStatus === "CANCELLED")
	) {
		return { kind: "failed" };
	}
	return { kind: "pending" };
}
