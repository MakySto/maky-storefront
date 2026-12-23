/**
 * The customer's wish to be asked for a rating after the delivery (`docs/design/reviews.md`).
 *
 * It lives in the checkout's public metadata, Saleor copies that onto the order and the CMS reads it there. The box
 * starts empty, nothing is written for a customer who leaves it so, and taking the tick away removes the record:
 * no record means no invitation.
 */

export const REVIEW_INVITATION_KEY = "maky_review_invitation";

/** What the box says and which wording that is: the record names the wording the customer agreed to. */
export interface ReviewInvitationBox {
	readonly label: string;
	readonly hint: string;
	readonly notice: string;
}

/** Whether the checkout holds the wish. Anything unreadable is no wish. */
export function recordedReviewInvitation(raw: string | null | undefined): boolean {
	if (!raw) return false;
	try {
		const record: unknown = JSON.parse(raw);
		return typeof record === "object" && record !== null && (record as { version?: unknown }).version === 1;
	} catch {
		return false;
	}
}

export const reviewInvitationRecord = (notice: string, at: Date): string =>
	JSON.stringify({ version: 1, at: at.toISOString(), notice });
