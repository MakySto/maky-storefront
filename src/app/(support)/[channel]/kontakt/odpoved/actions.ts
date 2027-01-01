"use server";

import { headers } from "next/headers";
import { checkRateLimit } from "@/lib/auth/auth-rate-limit";
import { CHANNEL_MAP, REVERSE_MAP } from "@/lib/channel-map";
import { isContactFormServable } from "@/lib/contact/servable";
import { submitFollowUpToPayload } from "@/lib/forms/payload-forms-client";
import { MAX_REPLY, REPLY_ID, REPLY_TOKEN } from "./validation";

export type ReplyResult = "received" | "invalid" | "badLink" | "blocked" | "unavailable";

// Neither the customer nor the conversation ID ever reaches the browser.
// Payload binds the one-use capability to the signed market and the thread.
export async function sendReply(
	channel: string,
	token: string,
	submissionId: string,
	text: string,
): Promise<ReplyResult> {
	const slug = typeof channel === "string" && REVERSE_MAP[channel];
	if (!slug || !isContactFormServable(slug)) return "unavailable";

	const request = await headers();
	const ip = request.get("x-forwarded-for")?.split(",")[0]?.trim() || request.get("x-real-ip") || "unknown";
	if (!checkRateLimit(`support:reply:${ip}`, { limit: 12, windowMs: 15 * 60_000 }).allowed) return "blocked";
	if (typeof token !== "string" || !REPLY_TOKEN.test(token)) return "badLink";
	if (typeof submissionId !== "string" || !REPLY_ID.test(submissionId)) return "invalid";
	if (
		typeof text !== "string" ||
		!text.trim() ||
		text.length > MAX_REPLY ||
		/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)
	) {
		return "invalid";
	}

	const result = await submitFollowUpToPayload({
		token,
		submissionId,
		message: text.trim(),
		market: CHANNEL_MAP[slug].country,
	});
	if (result.status === "ok") return "received";
	if (result.status === "rejected") {
		if ([400, 404, 409, 410].includes(result.httpStatus)) return "badLink";
		if (result.httpStatus === 429) return "blocked";
	}
	return "unavailable";
}
