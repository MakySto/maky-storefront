"use server";

import { reviewsCommand } from "../client";
import { limited, resultOf } from "../command";
import { dropGuestSession, keepGuestSession, readGuestSession, visitorId, type GuestPurpose } from "../guest";
import { writtenMarket } from "../markets";
import { done, failure, type Result } from "../result";

/**
 * How a guest gets to their own purchase. Every one of these runs because somebody pressed a button: opening a
 * link from an e-mail changes nothing, so a mail scanner that opens it first uses nothing up.
 *
 * None of them asks about a switch. The same link is how a guest gets back to a rating they already gave, and
 * that has to stay possible when nobody may write a new one: what a session may do is decided when it does it.
 */

const EMAIL = /^[^\s@]{1,120}@[^\s@]{1,120}\.[^\s@]{2,40}$/;
const ORDER = /^\s*(?:#|ord[- ]?)?\d{1,12}\s*$/i;
const TOKEN = /^[0-9a-f]{64}$/;

/** The answer is the same whether the pair fits or not, and so is what the page says. */
export async function requestAccess(
	channel: string,
	input: { order: string; email: string },
): Promise<Result<null>> {
	const market = writtenMarket(channel);
	if (!market) return failure("CAPABILITY_OFF");
	const held = await limited("access");
	if (held) return held;
	const email = String(input.email ?? "").trim();
	const orderNumber = String(input.order ?? "").trim();
	if (!ORDER.test(orderNumber)) return failure("INVALID_REQUEST", { field: "orderNumber" });
	if (!EMAIL.test(email)) return failure("INVALID_REQUEST", { field: "email" });
	const result = resultOf(
		await reviewsCommand("access/request", {
			email,
			market: market.code,
			orderNumber,
			visitor: await visitorId(),
		}),
	);
	return result.ok ? done(null) : result;
}

export async function openAccess(
	channel: string,
	purpose: GuestPurpose,
	token: string,
): Promise<Result<null>> {
	const market = writtenMarket(channel);
	if (!market) return failure("CAPABILITY_OFF");
	const held = await limited("exchange");
	if (held) return held;
	if (typeof token !== "string" || !TOKEN.test(token)) return failure("LINK_NOT_VALID");
	const result = resultOf(await reviewsCommand("access/exchange", { expects: purpose, token }));
	if (!result.ok) return result;
	await keepGuestSession(market, purpose, result.value);
	return done(null);
}

/** Ends the session here and in the CMS. The cookie goes even when the CMS does not answer. */
export async function leaveAccess(channel: string, purpose: GuestPurpose): Promise<Result<null>> {
	const market = writtenMarket(channel);
	if (!market) return failure("CAPABILITY_OFF");
	const session = await readGuestSession(purpose);
	await dropGuestSession(market, purpose);
	if (session) await reviewsCommand("access/revoke", { session });
	return done(null);
}

/** Works for a market whose reviews are switched off, too: nobody may be kept on a list by a switch. */
export async function unsubscribe(token: string): Promise<Result<null>> {
	const held = await limited("exchange");
	if (held) return held;
	if (typeof token !== "string" || !token || token.length > 120) return failure("LINK_NOT_VALID");
	const result = resultOf(await reviewsCommand("unsubscribe", { token }));
	return result.ok ? done(null) : result;
}
