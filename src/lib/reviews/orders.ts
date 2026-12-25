import "server-only";
import { ReviewOrdersDocument, type ReviewOrdersQuery } from "@/gql/graphql";
import { REVERSE_MAP } from "@/lib/channel-map";
import { expectedSaleorInstance } from "@/lib/fitment/saleor-instance";
import { executeAuthenticatedGraphQL } from "@/lib/graphql";
import { carriesInternalMarker } from "@/lib/product-code";
import { type Actor, type InvitationChoice, type OrderFacts } from "./contract/types.generated";
import { type ReviewsMarket } from "./markets";

/**
 * The signed-in customer's own purchases, read from Saleor with their own token for every single command. The
 * browser names an order; it never says what is in it, whose it is or whether it arrived.
 *
 * The CMS derives the same facts for a guest from the same fields (`maky-cms/src/saleor/orders.ts`), so both
 * ways in end at the same line of the same order and one purchase has one vote.
 */

export type AccountActor = Extract<Actor, { type: "account" }>;

type Order = NonNullable<NonNullable<ReviewOrdersQuery["me"]>["orders"]>["edges"][number]["node"];

/** Written by the checkout only for a ticked box. Anything unreadable means the customer did not ask. */
function invitationOf(document: string | null | undefined): InvitationChoiceOnOrder {
	try {
		const choice = JSON.parse(document ?? "null") as Partial<InvitationChoice> | null;
		return choice?.version === 1 && choice.at && !Number.isNaN(Date.parse(choice.at)) && choice.notice
			? { at: choice.at, notice: String(choice.notice).slice(0, 40) }
			: null;
	} catch {
		return null;
	}
}
type InvitationChoiceOnOrder = OrderFacts["invitation"];

/** An unnamed variant is named after its SKU, and on a set that ends in an internal code. */
function variantNameOf(line: Order["lines"][number]): string | null {
	const name = (line.translatedVariantName || line.variantName || "").slice(0, 300);
	return carriesInternalMarker(name) ? null : name || null;
}

export function orderFactsOf(order: Order, customerId: string, instance: string): OrderFacts | null {
	if (!order.userEmail) return null;
	return {
		channel: order.channel.slug,
		customerId,
		// The day of delivery is private metadata of the order, so a customer's token cannot read it. The CMS has
		// its own way to it; without one the customer is asked whether the goods arrived.
		deliveries: [],
		email: order.userEmail.trim().toLowerCase(),
		fulfillments: order.fulfillments.map(({ lines, status }) => ({
			lines: (lines ?? []).flatMap(({ orderLine, quantity }) =>
				orderLine ? [{ lineId: orderLine.id, quantity }] : [],
			),
			status,
		})),
		id: order.id,
		instance,
		invitation: invitationOf(order.invitation),
		lines: order.lines.map((line) => ({
			category: line.variant?.product.category?.slug ?? null,
			composition: line.variant?.composition || null,
			id: line.id,
			imageUrl: line.thumbnail?.url ?? null,
			name: (line.translatedProductName || line.productName).slice(0, 300),
			productId: line.variant?.product.id ?? null,
			quantity: line.quantity,
			variantId: line.variant?.id ?? null,
			variantName: variantNameOf(line),
			vehicle: line.vehicle?.trim().slice(0, 120) || null,
		})),
		number: order.number,
		placedAt: order.created,
		replaces: order.origin === "REISSUE" ? order.original ?? null : null,
		status: order.status,
	};
}

export type AccountRead =
	| { readonly status: "ok"; readonly actor: AccountActor; readonly next: string | null }
	| { readonly status: "signed-out" }
	| { readonly status: "unavailable" };

/** As many orders as one command may carry. */
const PAGE = 20;
const TIMEOUT_MS = 5_000;

export const isOrderNumber = (value: string): boolean => /^\d{1,9}$/.test(value);

/**
 * One order by its number, or one page of them, newest first. Asked for by number the customer's 101st order is
 * as near as the last one. Orders of other markets stay out: their ratings belong to their own market.
 */
export async function readAccountOrders(
	market: ReviewsMarket,
	{ number, after }: { number?: string; after?: string } = {},
): Promise<AccountRead> {
	const instance = expectedSaleorInstance();
	if (!instance) return { status: "unavailable" };
	const read = await executeAuthenticatedGraphQL(ReviewOrdersDocument, {
		variables: {
			first: number ? 1 : PAGE,
			after: after ?? null,
			where: number ? { number: { eq: Number(number) } } : null,
		},
		cache: "no-cache",
		retry: false,
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!read.ok) return { status: "unavailable" };
	const { me } = read.data;
	if (!me) return { status: "signed-out" };
	if (!me.orders) return { status: "unavailable" };
	const orders = me.orders.edges.flatMap(({ node }) =>
		REVERSE_MAP[node.channel.slug] === market.slug && (!number || node.number === number)
			? orderFactsOf(node, me.id, instance) ?? []
			: [],
	);
	return {
		status: "ok",
		actor: {
			type: "account",
			customerId: me.id,
			email: me.email.trim().toLowerCase(),
			instance,
			orders,
		},
		next: me.orders.pageInfo.hasNextPage ? me.orders.pageInfo.endCursor ?? null : null,
	};
}
