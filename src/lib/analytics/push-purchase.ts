import { buildPurchaseEvent, type PurchaseOrderInput } from "@/lib/analytics/purchase-event";
import { takeOrderPlaced } from "@/lib/analytics/purchase-marker";
import { purchaseUserData } from "@/lib/analytics/purchase-user-data";

type Contact = { phone?: string | null } | null | undefined;

export interface PurchaseOrder extends PurchaseOrderInput {
	userEmail?: string | null;
	billingAddress?: Contact;
	shippingAddress?: Contact;
}

export interface PurchasePage {
	/** The tab's session storage, where the checkout marked the order it has just placed. */
	tabStorage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
	/** Local storage, where the cookie banner keeps the customer's consent. */
	consentStorage: Pick<Storage, "getItem"> | null;
	dataLayer: { push(...items: unknown[]): unknown };
}

/**
 * The confirmation page's one measurement: `purchase` into `dataLayer` for the order this tab has just
 * placed, and nothing for any other view of a confirmation. Returns whether it pushed.
 *
 * The mark is taken before anything else, so a second call (a re-render, React's development double
 * effect, a reload) never pushes the same order again.
 */
export async function pushPurchaseOnce(
	orderId: string | null,
	order: PurchaseOrder | null,
	page: PurchasePage,
): Promise<boolean> {
	if (!order || !takeOrderPlaced(orderId, page.tabStorage)) return false;
	const event = buildPurchaseEvent(order);
	if (!event) return false;

	const userData = await purchaseUserData(
		{ email: order.userEmail, phone: order.billingAddress?.phone || order.shippingAddress?.phone },
		page.consentStorage,
	);
	// Clear the previous ecommerce object, as Google asks, so that no field of an earlier event is merged
	// into this one.
	page.dataLayer.push({ ecommerce: null });
	page.dataLayer.push(userData ? { ...event, user_data: userData } : event);
	return true;
}
