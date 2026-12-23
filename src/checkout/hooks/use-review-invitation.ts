import { useEffect, useState, type RefObject } from "react";
import { type ReviewInvitationBox } from "@/checkout/lib/review-invitation";
import { invitationChoiceFor } from "@/checkout/lib/review-invitation-choice";

/** Longer than a warm answer takes, shorter than a customer needs to get to the box. */
export const INVITATION_WAIT_MS = 2_500;

const isBox = (value: unknown): value is ReviewInvitationBox =>
	typeof value === "object" &&
	value !== null &&
	(["label", "hint", "notice"] as const).every(
		(name) => typeof (value as Record<string, unknown>)[name] === "string",
	);

/**
 * The box about an e-mail after the delivery. Buying never waits for it: it is asked for once the form is on the
 * screen, and an answer that comes late, or after the customer has started with the form, is dropped, because a
 * box that appears above the field somebody is filling in moves that field away.
 */
export function useReviewInvitation(
	channel: string | null,
	checkoutId: string,
	form: RefObject<HTMLElement | null>,
) {
	const [box, setBox] = useState<ReviewInvitationBox | null>(null);
	const [invited, setInvited] = useState(false);

	useEffect(() => {
		if (!channel) return;
		const stop = new AbortController();
		const timer = setTimeout(() => stop.abort(), INVITATION_WAIT_MS);
		const started = () => stop.abort();
		const element = form.current;
		element?.addEventListener("input", started, { once: true });
		element?.addEventListener("pointerdown", started, { once: true });
		fetch(`/api/reviews/invitation?channel=${encodeURIComponent(channel)}`, {
			cache: "no-store",
			signal: stop.signal,
		})
			.then((response) => (response.ok ? response.json() : null))
			.then((answer: unknown) => {
				if (stop.signal.aborted || !isBox(answer)) return;
				const choice = invitationChoiceFor(checkoutId);
				setInvited(choice?.state === "yes" && choice.notice === answer.notice);
				setBox(answer);
			})
			.catch(() => {})
			.finally(() => {
				clearTimeout(timer);
				element?.removeEventListener("input", started);
				element?.removeEventListener("pointerdown", started);
			});
		return () => {
			clearTimeout(timer);
			stop.abort();
		};
	}, [channel, checkoutId, form]);

	return { box, invited, setInvited } as const;
}
