import { codBaseId } from "@/checkout/lib/cod";
import type { EcommercePayload } from "@/lib/analytics/ecommerce";
import { cartPayload, type CartLineLike } from "@/lib/analytics/items";

/**
 * The three checkout events of the measurement (`ecommerce.ts`), read from the checkout the payment app holds:
 *
 * - `begin_checkout` when the checkout opens with something in it;
 * - `add_shipping_info` when the customer reaches the payment step with a delivery chosen, under that delivery's
 *   base (Slovak) name. Cash on delivery is a twin method that costs the fee more (`checkout/lib/cod.ts`); the twin
 *   is reported under its base method, so choosing "Dobierka" on the payment step is not a second delivery;
 * - `add_payment_info` when the customer submits a payment: the card or wallet form, the free order, or cash on
 *   delivery (`payment_type` as in `purchase`).
 *
 * Each is sent once per checkout in a tab (`firstTimeInTab`), with the keys below: a reload, a step back or a second
 * attempt after a declined card is not another customer entering the checkout.
 */

interface Money {
	amount: number;
	currency: string;
}

export interface CheckoutLike {
	id: string;
	voucherCode?: string | null;
	totalPrice: { gross: Money };
	deliveryMethod?: { id?: string } | null;
	shippingMethods: ReadonlyArray<{
		id: string;
		name: string;
		metadata?: ReadonlyArray<{ key: string; value: string }> | null;
	}>;
	lines: ReadonlyArray<CartLineLike>;
}

function coupon(checkout: CheckoutLike): { coupon?: string } {
	const code = checkout.voucherCode?.trim();
	return code ? { coupon: code } : {};
}

/** The payload of a checkout event: every line, the checkout's currency and code, and what the step adds. */
export function checkoutPayload(
	checkout: CheckoutLike,
	extra: Omit<EcommercePayload, "items" | "currency" | "value" | "coupon"> = {},
): EcommercePayload | null {
	return cartPayload(checkout.lines, checkout.totalPrice.gross.currency, { ...coupon(checkout), ...extra });
}

/** The chosen delivery as the customer chose it: a cash-on-delivery twin is its base method. */
export function chosenDelivery(checkout: CheckoutLike): { id: string; name: string } | null {
	const id = checkout.deliveryMethod?.id;
	if (!id) return null;
	const method = checkout.shippingMethods.find((candidate) => candidate.id === id);
	if (!method) return null;
	const baseId = codBaseId(method);
	const base = baseId ? checkout.shippingMethods.find((candidate) => candidate.id === baseId) : null;
	return base ?? method;
}

export const beginCheckoutKey = (checkout: Pick<CheckoutLike, "id">) => `begin_checkout:${checkout.id}`;
export const shippingInfoKey = (checkout: Pick<CheckoutLike, "id">, deliveryId: string) =>
	`add_shipping_info:${checkout.id}:${deliveryId}`;
export const paymentInfoKey = (checkout: Pick<CheckoutLike, "id">, paymentType: string) =>
	`add_payment_info:${checkout.id}:${paymentType}`;
