/**
 * The customer's wish to be asked for a rating after the delivery (`docs/design/reviews.md`).
 *
 * The wish travels with the one request that places the order, never before it. An earlier version wrote it to
 * the checkout when the first step was saved. A customer who then took the tick away while Saleor did not
 * answer kept the old "yes" on the checkout, and the order would have carried it. Now the browser remembers the
 * wish (`review-invitation-choice`), and `checkoutComplete` writes it to the order together with everything
 * else, over whatever was there. What cannot be read or does not fit this purchase is written as no wish.
 *
 * Two records, so that a reader of either is safe:
 *
 *   maky_review_invitation         {version, at, notice} for a "yes", an empty value for anything else
 *   maky_review_invitation_proof   what was decided, for which completion, recipient, market and purpose
 *
 * The CMS may only send when the proof says "yes" and all of it matches the order.
 */
export const REVIEW_INVITATION_KEY = "maky_review_invitation";
export const REVIEW_INVITATION_PROOF_KEY = "maky_review_invitation_proof";

/** What the box says and which wording that is: the record names the wording the customer agreed to. */
export interface ReviewInvitationBox {
	readonly label: string;
	readonly hint: string;
	readonly notice: string;
}

/** `no`: the customer saw the box and left it empty or took the tick away. */
export interface ReviewInvitationChoice {
	readonly state: "yes" | "no";
	readonly notice: string;
	/** The address the choice was made for. Another address needs a choice of its own. */
	readonly email: string;
}

/** `unknown`: no choice reached the completion, or one that does not belong to it. Nobody is invited on it. */
export type ReviewInvitationState = ReviewInvitationChoice["state"] | "unknown";

export const invitationEmail = (email: string | null | undefined): string =>
	(email ?? "").trim().toLowerCase();

/** The choice as it came from a browser, or `null`. */
export function readInvitationChoice(value: unknown): ReviewInvitationChoice | null {
	if (typeof value !== "object" || value === null) return null;
	const { state, notice, email } = value as Record<string, unknown>;
	return (state === "yes" || state === "no") &&
		typeof notice === "string" &&
		notice.length <= 40 &&
		typeof email === "string"
		? { state, notice, email: invitationEmail(email) }
		: null;
}
