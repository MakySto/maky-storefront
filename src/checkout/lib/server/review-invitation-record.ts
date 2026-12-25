import "server-only";
import { createHash, randomUUID } from "node:crypto";
import {
	invitationEmail,
	readInvitationChoice,
	REVIEW_INVITATION_KEY,
	REVIEW_INVITATION_PROOF_KEY,
	type ReviewInvitationState,
} from "@/checkout/lib/review-invitation";
import { reviewsMarket } from "@/lib/reviews/markets";

/** The recipient without the address: an order's public metadata can be read by whoever holds its id. */
export const recipientDigest = (email: string): string =>
	`sha256:${createHash("sha256").update(invitationEmail(email)).digest("hex")}`;

/**
 * What `checkoutComplete` writes to the order about the invitation, or `undefined` in a market without ratings.
 *
 * `sent` comes from a browser, so it only counts when it fits what the server reads itself: the wording this
 * market shows now and the address on the checkout at this moment. It never fails and never waits for the CMS.
 */
export function invitationMetadata(
	checkout:
		| { readonly email?: string | null; readonly channel: { readonly slug: string } }
		| null
		| undefined,
	sent: unknown,
	{ now = new Date(), completion = randomUUID() }: { now?: Date; completion?: string } = {},
): Array<{ key: string; value: string }> | undefined {
	const market = checkout ? reviewsMarket(checkout.channel.slug) : null;
	if (!checkout || !market) return undefined;
	const choice = readInvitationChoice(sent);
	const { notice } = market.copy.checkout;
	const email = invitationEmail(checkout.email);
	const fits = Boolean(choice && email && choice.email === email && choice.notice === notice);
	const state: ReviewInvitationState = choice && fits ? choice.state : "unknown";
	const at = now.toISOString();
	return [
		{
			key: REVIEW_INVITATION_KEY,
			value: state === "yes" ? JSON.stringify({ version: 1, at, notice }) : "",
		},
		{
			key: REVIEW_INVITATION_PROOF_KEY,
			value: JSON.stringify({
				version: 1,
				purpose: "review-invitation",
				state,
				at,
				completion,
				notice: state === "unknown" ? null : notice,
				market: market.code,
				recipient: email ? recipientDigest(email) : null,
			}),
		},
	];
}
