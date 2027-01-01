import "server-only";
import { CurrentUserDocument, CurrentUserOrdersPaginatedDocument } from "@/gql/graphql";
import { executeAuthenticatedGraphQL } from "@/lib/graphql";
import { hasAuthSession } from "@/lib/auth/has-auth-session";
import { formatOrderNumber } from "@/lib/order-number";
import { type ContactSubmission } from "@/lib/forms/contact-contract";

/**
 * Resolve ownership in Saleor's session-scoped me.orders. A manually entered
 * reference remains useful to support even if the session expired, lookup
 * failed or the order is older than the account's first 100 orders.
 */
export async function contactIdentity(
	email: string,
	number: string | null,
): Promise<Pick<ContactSubmission, "source" | "order">> {
	const order = number ? { orderNumber: number } : null;
	const manual = { source: "guest" as const, order };
	if (!(await hasAuthSession())) return manual;

	if (!number) {
		const profile = await executeAuthenticatedGraphQL(CurrentUserDocument, { cache: "no-cache" });
		return profile.ok && profile.data.me?.email.toLowerCase() === email
			? { source: "account", order: null }
			: manual;
	}

	const result = await executeAuthenticatedGraphQL(CurrentUserOrdersPaginatedDocument, {
		variables: { first: 100 },
		cache: "no-cache",
	});
	const me = result.ok ? result.data.me : null;
	if (!me || me.email.toLowerCase() !== email) return manual;
	const match = me.orders?.edges.find(
		({ node }) => number === node.number || number === formatOrderNumber(node.number),
	);
	return {
		source: "account",
		order: match
			? {
					orderNumber: number,
					saleorCustomerId: me.id,
					saleorOrderId: match.node.id,
				}
			: order,
	};
}
