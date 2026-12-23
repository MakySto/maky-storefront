import "server-only";
import { CurrentUserDocument } from "@/gql/graphql";
import { hasAuthSession } from "@/lib/auth/has-auth-session";
import { expectedSaleorInstance } from "@/lib/fitment/saleor-instance";
import { executeAuthenticatedGraphQL } from "@/lib/graphql";
import { type Actor } from "./contract/types.generated";
import { readGuestSession } from "./guest";
import { type ReviewsMarket } from "./markets";
import { isOrderNumber, readAccountOrders, type AccountActor } from "./orders";
import { done, failure, type Result } from "./result";

/**
 * Who sends a command. The page says which door the customer came through, never who they are: a guest is a
 * session of one order in a cookie, a customer is whoever Saleor says is signed in at this moment. An account
 * that was signed out or changed in another tab therefore cannot send a choice made for the previous one.
 */
export type Door =
	| { readonly as: "guest" }
	/** The account; for a new rating also which of its orders, by the number. */
	| { readonly as: "account"; readonly order?: string };

export async function actorFor(market: ReviewsMarket, door: Door): Promise<Result<Actor>> {
	if (door.as === "guest") {
		const session = await readGuestSession("review");
		return session ? done({ type: "session", session }) : failure("SESSION_ENDED");
	}
	if (!door.order || !isOrderNumber(door.order)) return failure("NOT_FOUND");
	const read = await readAccountOrders(market, { number: door.order });
	if (read.status === "signed-out") return failure("SIGNED_OUT");
	if (read.status === "unavailable") return failure("ORDERS_UNAVAILABLE");
	return read.actor.orders.length ? done(read.actor) : failure("NOT_FOUND");
}

/** The account alone, for what needs no order: own ratings, own questions, a vote. */
export async function accountAlone(): Promise<Result<AccountActor>> {
	const instance = expectedSaleorInstance();
	if (!instance) return failure("UNAVAILABLE");
	if (!(await hasAuthSession())) return failure("SIGNED_OUT");
	const read = await executeAuthenticatedGraphQL(CurrentUserDocument, {
		cache: "no-cache",
		retry: false,
		signal: AbortSignal.timeout(3_500),
	});
	if (!read.ok) return failure("UNAVAILABLE");
	const { me } = read.data;
	return me
		? done({
				type: "account",
				customerId: me.id,
				email: me.email.trim().toLowerCase(),
				instance,
				orders: [],
			})
		: failure("SIGNED_OUT");
}

/**
 * The author without an order. Changing or taking back what they wrote must not depend on whether Saleor can
 * list their purchases right now.
 */
export async function authorFor(door: Door): Promise<Result<Actor>> {
	if (door.as === "account") return accountAlone();
	const session = await readGuestSession("review");
	return session ? done({ type: "session", session }) : failure("SESSION_ENDED");
}
