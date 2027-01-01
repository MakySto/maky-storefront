import "server-only";
import { randomBytes } from "crypto";
import { cookies } from "next/headers";
import { sessionCookieNames, tokenUserHint } from "../../auth/storefront-tokens";
import { browserId, UNSETTLED_KEPT_MS } from "./attempt-store";
import { type NoticeSession } from "./service";

/**
 * The browser's own key: random, unreadable by scripts, and without any meaning outside the attempt
 * store. It lets a guest see the result of their own notice again and nobody else. It is set when a
 * customer goes to the review, never by opening the page.
 */
const COOKIE = "maky_withdrawal";
const KEY = /^[\w-]{43}$/;

/**
 * Who is asking. The customer id is read from the session cookie without asking Saleor, so that a
 * notice described by hand works while Saleor is down. It decides only whether two requests come
 * from the same sign-in; every order is still verified by Saleor.
 */
export async function readNoticeSession(channel: string): Promise<NoticeSession | null> {
	const jar = await cookies();
	const key = jar.get(COOKIE)?.value;
	return key && KEY.test(key) ? { channel, browser: browserId(key), user: signedInUser(jar) } : null;
}

/** The same, and the browser gets a key when it has none. Only for a server action. */
export async function openNoticeSession(channel: string): Promise<NoticeSession> {
	const existing = await readNoticeSession(channel);
	if (existing) return existing;
	const jar = await cookies();
	const key = randomBytes(32).toString("base64url");
	jar.set(COOKIE, key, {
		httpOnly: true,
		secure: process.env.NODE_ENV === "production",
		sameSite: "lax",
		path: "/",
		maxAge: UNSETTLED_KEPT_MS / 1000,
	});
	return { channel, browser: browserId(key), user: signedInUser(jar) };
}

function signedInUser(jar: Awaited<ReturnType<typeof cookies>>): string | null {
	const api = process.env.NEXT_PUBLIC_SALEOR_API_URL;
	if (!api) return null;
	const names = sessionCookieNames(api);
	const access = jar.get(names.access)?.value;
	const refresh = jar.get(names.refresh)?.value;
	if (!access && !refresh) return null;
	// An unreadable token is a sign-in we cannot name. It must not pass for "nobody".
	return tokenUserHint(access, api) ?? tokenUserHint(refresh, api) ?? "unknown";
}
