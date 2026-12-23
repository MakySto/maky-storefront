import "server-only";
import { headers } from "next/headers";
import { checkRateLimit } from "@/lib/auth/auth-rate-limit";
import { type ReviewsOutcome } from "./client";
import { failure, type Failure, type Result } from "./result";

/** The outcome of the CMS in the browser's terms. */
export function resultOf<T>(outcome: ReviewsOutcome<T>): Result<T> {
	if (outcome.status === "ok") return { ok: true, value: outcome.value };
	return outcome.status === "rejected"
		? failure(outcome.code, { field: outcome.field, seconds: outcome.retryAfterSeconds })
		: failure("UNAVAILABLE");
}

const MINUTE = 60_000;

/**
 * Attempts per address of a visitor, in front of the limits of the CMS (which count per mailbox, order and
 * browser). One household or one office shares an address, so these are generous.
 */
const LIMITS = {
	access: { limit: 12, windowMs: 15 * MINUTE },
	exchange: { limit: 30, windowMs: 15 * MINUTE },
	ask: { limit: 12, windowMs: 60 * MINUTE },
	write: { limit: 40, windowMs: 15 * MINUTE },
	upload: { limit: 60, windowMs: 60 * MINUTE },
	signal: { limit: 60, windowMs: 10 * MINUTE },
	read: { limit: 240, windowMs: MINUTE },
} as const;

export type LimitedPurpose = keyof typeof LIMITS;

export function addressOf(bag: Headers): string {
	return bag.get("x-forwarded-for")?.split(",")[0]?.trim() || bag.get("x-real-ip") || "unknown";
}

/** `null` while the visitor may go on. */
export async function limited(purpose: LimitedPurpose): Promise<Failure | null> {
	const check = checkRateLimit(`reviews:${purpose}:${addressOf(await headers())}`, LIMITS[purpose]);
	return check.allowed ? null : failure("TOO_MANY_REQUESTS", { seconds: check.retryAfterSeconds });
}
