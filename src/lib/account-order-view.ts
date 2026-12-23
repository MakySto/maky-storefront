import {
	receiptPayment,
	type ReceiptOrder,
	type ReceiptPayment,
} from "@/checkout/views/order-confirmation/receipt-payment";
import { isCodDelivery } from "@/checkout/lib/cod";
import { carriesInternalMarker, publicProductCode } from "@/lib/product-code";
import { historicalOrderLineName, type HistoricalOrderLine } from "@/lib/withdrawal/order-line-name";

/** What the order in the customer's account says beyond the raw fields of the query. */

/** Statuses after which nobody pays any more: only money that has moved is worth saying. */
const CLOSED: ReadonlySet<string> = new Set(["CANCELED", "EXPIRED", "RETURNED"]);

export type AccountOrderPayment =
	| { kind: Exclude<ReceiptPayment["kind"], "cod" | "paid" | "pending"> }
	| { kind: "paid"; method: "cod" | "online" | null }
	/** Saleor or the bank is still working on a payment the customer has made. */
	| { kind: "pending" }
	/** Nothing has been paid and nothing says that a payment is on its way. */
	| { kind: "notPaid" }
	| { kind: "cod"; due: { amount: number; currency: string } };

/**
 * The confirmation page's rule (`receiptPayment`), with the two differences an order read weeks later needs: a
 * closed order asks for nothing, and "we are still processing your payment" is only said of an order that came
 * from the checkout, where paying online comes before the order. An order entered by hand in Saleor is simply
 * not paid yet.
 */
export function accountOrderPayment(
	order: ReceiptOrder & { readonly status: string; readonly origin: string },
): AccountOrderPayment | null {
	const payment = receiptPayment(order);
	const moved = ["paid", "refunded", "partiallyRefunded"].includes(payment.kind);
	if (CLOSED.has(order.status) && !moved) return null;

	if (payment.kind === "paid") {
		if (isCodDelivery(order.deliveryMethod)) return { kind: "paid", method: "cod" };
		return { kind: "paid", method: order.origin === "CHECKOUT" ? "online" : null };
	}
	if (payment.kind === "pending") {
		// Without its delivery the order cannot say whether it was cash on delivery, so it claims no payment.
		const online = order.origin === "CHECKOUT" && Boolean(order.deliveryMethod);
		return online || order.paymentStatus === "PENDING" ? { kind: "pending" } : { kind: "notPaid" };
	}
	return payment as AccountOrderPayment;
}

/** The delivery the order was bought with: in the market's language where Saleor has it, else as recorded. */
export function orderDeliveryName(order: {
	readonly shippingMethodName?: string | null;
	readonly deliveryMethod?: object | null;
}): string | null {
	const method = order.deliveryMethod as { translation?: { name?: string | null } | null } | null | undefined;
	return method?.translation?.name?.trim() || order.shippingMethodName?.trim() || null;
}

export interface OrderLineLabels {
	readonly productName: string;
	/** What tells the bought variant apart ("120 cm"), when it is a word for people. */
	readonly variant: string | null;
	/** The public code, when the name does not already say it. */
	readonly code: string | null;
}

/**
 * What a bought line is called, each fact once: "Snehové reťaze … – N16105" needs no second N16105 under it.
 *
 * The code is the recorded variant name when that is a code (`publicProductCode`), never `productSku`: on a set
 * the SKU carries CFM's internal suffix, which must not reach a customer.
 */
export function orderLineLabels(line: HistoricalOrderLine): OrderLineLabels {
	const { productName, variantName } = historicalOrderLineName(line);
	const recorded = line.translatedVariantName?.trim() || line.variantName?.trim() || null;
	const code = publicProductCode({ name: recorded, id: line.productVariantId });
	if (code) return { productName, variant: null, code: saysCode(productName, code) ? null : code };
	const silent = !variantName || carriesInternalMarker(variantName) || saysCode(productName, variantName);
	return { productName, variant: silent ? null : variantName, code: null };
}

/** Whether the text holds the code as a word of its own: "N1610" is not said by "N16105". */
function saysCode(text: string | null | undefined, code: string): boolean {
	const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(text ?? "");
}

type ComparableAddress = {
	readonly firstName: string;
	readonly lastName: string;
	readonly companyName: string;
	readonly streetAddress1: string;
	readonly streetAddress2: string;
	readonly city: string;
	readonly postalCode: string;
	readonly countryArea: string;
	readonly country: { readonly code: string };
};

/** Whether both addresses would print the same, so that one of them is enough. */
export function sameAddress(
	a: ComparableAddress | null | undefined,
	b: ComparableAddress | null | undefined,
): boolean {
	if (!a || !b) return false;
	const print = (address: ComparableAddress) =>
		[
			address.firstName,
			address.lastName,
			address.companyName,
			address.streetAddress1,
			address.streetAddress2,
			address.city,
			address.postalCode.replace(/\s/g, ""),
			address.countryArea,
			address.country.code,
		]
			.map((part) => part.trim().toLowerCase())
			.join("\n");
	return print(a) === print(b);
}
