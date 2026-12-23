"use server";

import { accountAlone } from "../actor";
import { reviewsCommand } from "../client";
import { limited, resultOf } from "../command";
import { type RequestReports } from "../contract/types.generated";
import { visitorId } from "../guest";
import { writtenMarket } from "../markets";
import { done, failure, type Result } from "../result";
import { allowed } from "../settings";

export interface Post {
	readonly type: "review" | "answer";
	readonly id: string;
}

/** What has to be on for the post to stand on a page at all. */
const shownBy = (post: Post) => (post.type === "answer" ? "questions" : "reading");

/** Returns the number that stands beside the button. A second click takes the vote back. */
export async function markHelpful(channel: string, post: Post, active: boolean): Promise<Result<number>> {
	// Taking a vote back works whatever is switched off.
	const on = active === true ? await allowed(channel, shownBy(post)) : null;
	if (on && !on.ok) return on;
	if (!writtenMarket(channel)) return failure("CAPABILITY_OFF");
	const held = await limited("signal");
	if (held) return held;
	const account = await accountAlone();
	const result = resultOf(
		await reviewsCommand("signals/helpful", {
			// A signed-in customer votes as the account, so a second browser adds nothing and nobody can vote for
			// their own post.
			actor: account.ok ? account.value : null,
			active: active === true,
			id: post.id,
			type: post.type,
			visitor: await visitorId(),
		}),
	);
	return result.ok ? done(result.value.helpful) : result;
}

export async function reportPost(
	channel: string,
	post: Post,
	{ reason, note }: { reason: RequestReports["reason"]; note: string },
): Promise<Result<null>> {
	const on = await allowed(channel, shownBy(post));
	if (!on.ok) return on;
	const held = await limited("signal");
	if (held) return held;
	const result = resultOf(
		await reviewsCommand("reports", {
			id: post.id,
			note: note.trim() || null,
			reason,
			type: post.type,
			visitor: await visitorId(),
		}),
	);
	return result.ok ? done(null) : result;
}
