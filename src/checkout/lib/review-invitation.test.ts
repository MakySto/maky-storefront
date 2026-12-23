import { describe, expect, it } from "vitest";
import schema from "@/lib/reviews/contract/reviews-v1/schema.json";
import { reviewsCopy } from "@/lib/reviews/copy";
import { recordedReviewInvitation, REVIEW_INVITATION_KEY, reviewInvitationRecord } from "./review-invitation";

describe("the wish to be invited to rate a purchase", () => {
	const { notice } = reviewsCopy("sk-SK")!.checkout;
	const at = new Date("2026-12-23T10:00:00Z");

	it("is the record the CMS reads from the order", () => {
		const record = JSON.parse(reviewInvitationRecord(notice, at)) as Record<string, unknown>;
		const { invitationChoice } = schema.$defs;
		expect(Object.keys(record).sort()).toEqual([...invitationChoice.required].sort());
		expect(record).toEqual({ version: 1, at: "2026-12-23T10:00:00.000Z", notice });
		expect(notice).toMatch(new RegExp(invitationChoice.properties.notice.pattern));
		expect(invitationChoice.description).toContain(`\`${REVIEW_INVITATION_KEY}\``);
	});

	it("shows a ticked box only for a record that says so", () => {
		expect(recordedReviewInvitation(reviewInvitationRecord(notice, at))).toBe(true);
		for (const raw of [undefined, null, "", "null", "true", "{}", "{", '{"version":2}', "[1]"])
			expect(recordedReviewInvitation(raw)).toBe(false);
	});
});
