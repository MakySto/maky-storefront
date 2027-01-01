import "server-only";
import { cache } from "react";
import {
	WithdrawalOrderChoicesDocument,
	WithdrawalOrderDocument,
	type WithdrawalOrderQuery,
} from "@/gql/graphql";
import { executeAuthenticatedGraphQL } from "@/lib/graphql";
import { formatOrderNumber } from "@/lib/order-number";
import { carriesInternalMarker, publicProductCode } from "@/lib/product-code";
import { WITHDRAWAL_LIMITS } from "./contract";
import { historicalOrderLineName } from "./order-line-name";
import { parseQuantity, type QuantityProblem } from "./quantity";

/**
 * The signed-in customer's own orders, for the account mode of the withdrawal form.
 *
 * Ownership is not something this module checks. It is something Saleor's `me.orders`
 * guarantees, because the query is scoped to the session and cannot return anybody
 * else's order. That is exactly why every ownership decision goes through here rather
 * than through an id supplied by the browser: an id in a form field is a claim, and a
 * claim about whose order it is has no value at all.
 *
 * One order is read by its id (`where: { ids }`), so the 101st order opens exactly like
 * the newest one. The picker reads a page of numbers and dates and nothing else: the
 * browser never receives the lines or addresses of orders the customer did not open.
 */

export interface OwnedOrderLine {
	/** Saleor's order line id. The line's identity: never the SKU and never its position. */
	readonly id: string;
	/** The full name with size and variant, as it will be stored and printed. */
	readonly productName: string;
	/** The product alone and what tells this line from its neighbours, for the picker's two rows of text. */
	readonly name: string;
	readonly detail: string | null;
	readonly sku: string | null;
	/** Pieces bought. */
	readonly quantity: number;
	readonly image: { readonly url: string; readonly alt: string } | null;
}

export interface OwnedOrder {
	readonly id: string;
	readonly number: string;
	readonly createdAt: string;
	readonly lines: readonly OwnedOrderLine[];
}

/** What the picker needs to name an order. */
export type OwnedOrderChoice = Pick<OwnedOrder, "id" | "number" | "createdAt">;

export interface OwnedOrderChoices {
	readonly orders: readonly OwnedOrderChoice[];
	/** Cursor of the next page, or `null` when there are no older orders. */
	readonly next: string | null;
}

type OrderNode = NonNullable<NonNullable<WithdrawalOrderQuery["me"]>["orders"]>["edges"][number]["node"];

export function toOwnedOrder(node: Pick<OrderNode, "id" | "number" | "created" | "lines">): OwnedOrder {
	return {
		id: node.id,
		number: node.number,
		createdAt: node.created,
		// Every line with something bought on it, including one whose variant was deleted since. A line
		// that is not shown is a line the customer cannot withdraw from.
		lines: node.lines
			.filter((line) => line.quantity > 0)
			.map((line) => {
				const variant = line.translatedVariantName || line.variantName;
				const product = line.translatedProductName || line.productName;
				// Saleor names an unnamed variant after its SKU, and on a set that ends in an internal code. A code
				// that the product already carries in its name is not said twice.
				const silent = carriesInternalMarker(variant) || product.split(/[\s,()]+/).includes(variant.trim());
				const name = historicalOrderLineName(
					silent ? { ...line, variantName: "", translatedVariantName: "" } : line,
				);
				const code = publicProductCode({ name: variant, id: line.productVariantId });
				return {
					id: line.id,
					productName: name.fullName,
					name: name.productName,
					detail: name.detail,
					sku: silent || code === name.variantName ? null : code,
					quantity: line.quantity,
					image: line.thumbnail ? { url: line.thumbnail.url, alt: line.thumbnail.alt ?? "" } : null,
				};
			}),
	};
}

const READ_TIMEOUT_MS = 5_000;

export type OwnedOrderResult =
	| { readonly status: "ok"; readonly order: OwnedOrder; readonly userId: string }
	/** No such order for this customer in this market. Never says which of the two it is. */
	| { readonly status: "notFound" }
	/** Signed out, or Saleor did not answer. The manual route stays open in both cases. */
	| { readonly status: "unavailable" };

/** One order of the session, in one market. Memoised per request: the page and the action both want it. */
export const loadOwnedOrder = cache(async (channel: string, orderId: string): Promise<OwnedOrderResult> => {
	const result = await executeAuthenticatedGraphQL(WithdrawalOrderDocument, {
		variables: { id: orderId },
		cache: "no-cache",
		retry: false,
		signal: AbortSignal.timeout(READ_TIMEOUT_MS),
	});
	if (!result.ok || !result.data.me) return { status: "unavailable" };

	const node = result.data.me.orders?.edges[0]?.node;
	// The id is compared again because the answer decides whose contract is being withdrawn from.
	if (!node || node.id !== orderId || node.channel.slug !== channel) return { status: "notFound" };
	return { status: "ok", order: toOwnedOrder(node), userId: result.data.me.id };
});

const CHOICES_PER_PAGE = 20;
/** Pages read for one request, so a customer with orders in other markets still gets a useful first page. */
const MAX_PAGES_PER_READ = 5;

/** The next page of the customer's orders in this market. An empty page is a normal answer. */
export async function loadOwnedOrderChoices(
	channel: string,
	after: string | null = null,
): Promise<OwnedOrderChoices> {
	const orders: OwnedOrderChoice[] = [];
	let cursor = after;
	for (let page = 0; page < MAX_PAGES_PER_READ; page++) {
		const result = await executeAuthenticatedGraphQL(WithdrawalOrderChoicesDocument, {
			variables: { first: CHOICES_PER_PAGE, after: cursor },
			cache: "no-cache",
			retry: false,
			signal: AbortSignal.timeout(READ_TIMEOUT_MS),
		});
		const connection = result.ok ? result.data.me?.orders : null;
		if (!connection) return { orders, next: null };
		for (const { node } of connection.edges) {
			if (node.channel.slug !== channel) continue;
			orders.push({ id: node.id, number: node.number, createdAt: node.created });
		}
		cursor = connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor ?? null : null;
		if (cursor === null || orders.length > 0) break;
	}
	return { orders, next: cursor };
}

export interface VerifiedLine {
	readonly id: string;
	readonly productName: string;
	readonly sku: string | null;
	readonly quantity: number;
}

export interface VerifiedOrderSelection {
	readonly userId: string;
	readonly saleorOrderId: string;
	readonly orderNumber: string;
	/** Exactly the lines and quantities that were claimed, with the order's own names. */
	readonly lines: readonly VerifiedLine[];
	/**
	 * Every line of the order for the whole-order overview, or `null` when the contract cannot carry
	 * all of them. Never a part of the order: a cut list would read as the whole one.
	 */
	readonly customerOrderItems: readonly { readonly name: string; readonly quantity: number }[] | null;
}

export type SelectionProblem =
	/** The order is not this customer's in this market, or no longer readable. Deliberately one answer. */
	| "orderNotVerified"
	/** Saleor or the session did not answer. */
	| "unavailable"
	/** A line that is not on the order, or the same line twice. */
	| "lineNotVerified"
	| "quantity"
	/** The order's own name for the line does not fit the contract. */
	| "nameTooLong";

export type VerifyOrderSelectionResult =
	| { readonly ok: true; readonly value: VerifiedOrderSelection }
	| {
			readonly ok: false;
			readonly problem: SelectionProblem;
			/** Set only for a line of the customer's own order. */
			readonly orderLineId?: string;
			readonly quantityProblem?: QuantityProblem;
	  };

/**
 * Check a selection against the session, and accept it whole or not at all.
 *
 * The browser proposes an order id, line ids and quantities; none of it is trusted. A claim that
 * does not match is REFUSED rather than repaired. The earlier version dropped an unknown line and
 * lowered a quantity to what was bought, and so could store a notice with a scope the customer
 * never confirmed. The names always come from the order, never from the claim.
 *
 * A refusal says nothing about somebody else's order: a foreign id, a foreign line and an id that
 * exists nowhere get the same answer.
 */
export async function verifyOrderSelection(input: {
	readonly channel: string;
	readonly claimedOrderId: string;
	readonly claimedLines: readonly { readonly orderLineId: string | null; readonly quantity: unknown }[];
}): Promise<VerifyOrderSelectionResult> {
	const loaded = await loadOwnedOrder(input.channel, input.claimedOrderId);
	if (loaded.status === "unavailable") return { ok: false, problem: "unavailable" };
	if (loaded.status === "notFound") return { ok: false, problem: "orderNotVerified" };

	const { order } = loaded;
	const byId = new Map(order.lines.map((line) => [line.id, line]));
	const seen = new Set<string>();
	const lines: VerifiedLine[] = [];

	for (const claimed of input.claimedLines) {
		const line = claimed.orderLineId ? byId.get(claimed.orderLineId) : undefined;
		if (!line || seen.has(line.id)) return { ok: false, problem: "lineNotVerified" };
		seen.add(line.id);

		const quantity = parseQuantity(
			claimed.quantity,
			Math.min(line.quantity, WITHDRAWAL_LIMITS.quantityPerItem),
		);
		if (!quantity.ok) {
			return { ok: false, problem: "quantity", orderLineId: line.id, quantityProblem: quantity.problem };
		}
		if (line.productName.length > WITHDRAWAL_LIMITS.productName) {
			return { ok: false, problem: "nameTooLong", orderLineId: line.id };
		}
		lines.push({ id: line.id, productName: line.productName, sku: line.sku, quantity: quantity.value });
	}

	const overviewFits =
		order.lines.length <= WITHDRAWAL_LIMITS.items &&
		order.lines.every(
			(line) =>
				line.productName.length <= WITHDRAWAL_LIMITS.productName &&
				line.quantity <= WITHDRAWAL_LIMITS.customerOrderItemQuantity,
		);

	// The customer-facing string, not Saleor's bare integer. This value becomes
	// `contract.orderNumber` in the stored notice and is printed on the receipt and in
	// both e-mails, so it has to be the identifier the customer was actually shown.
	// The machine handle travels separately as `saleorOrderId`.
	return {
		ok: true,
		value: {
			userId: loaded.userId,
			saleorOrderId: order.id,
			orderNumber: formatOrderNumber(order.number),
			lines,
			customerOrderItems: overviewFits
				? order.lines.map((line) => ({ name: line.productName, quantity: line.quantity }))
				: null,
		},
	};
}
