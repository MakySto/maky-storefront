"use client";

import { RefreshStorefrontSessionDocument, type RefreshStorefrontSessionMutation } from "@/gql/graphql";
import { ACCESS_TOKEN_MAX_AGE, decodeCookieValue } from "./constants";
import { canRequestUser, sessionCookieNames } from "./storefront-tokens";

function read(name: string) {
	const prefix = name + "=";
	const item = document.cookie.split(/;\s*/).find((pair) => pair.startsWith(prefix));
	return item ? decodeCookieValue(item.slice(prefix.length)) : undefined;
}

function write(name: string, value: string, seconds: number) {
	const secure = location.protocol === "https:" ? "; Secure" : "";
	document.cookie =
		name + "=" + encodeURIComponent(value) + "; Path=/; SameSite=Lax; Max-Age=" + seconds + secure;
}

/**
 * Use the same tokenRefresh operation and browser cookies as the Saleor SDK.
 * fetchWithAuth would also make a second request and write the response even
 * after sign-out. Stage this one result until the original cookies still match.
 */
async function renew(serverTime: number) {
	const api = process.env.NEXT_PUBLIC_SALEOR_API_URL;
	if (!api) return false;
	const names = sessionCookieNames(api);
	const access = read(names.access);
	if (canRequestUser(access, api, serverTime)) return true; // Another tab already renewed.
	const refreshToken = read(names.refresh);
	if (!refreshToken) return false;

	// Check the shared cookies even if our own request failed or timed out.
	// Another tab without Web Locks may have renewed this same session meanwhile.
	const result = await requestToken(api, refreshToken).catch(() => null);
	// The old access cookie may expire naturally while Saleor is answering.
	const currentAccess = read(names.access);
	if (read(names.refresh) !== refreshToken) return false;
	if (currentAccess !== undefined && currentAccess !== access) {
		return canRequestUser(currentAccess, api, serverTime);
	}
	if (!result) return false;
	if (result.errors.length) {
		// Network errors, throttling and upstream failures must leave both cookies alone.
		if (
			result.errors.some(({ code }) =>
				["JWT_INVALID_TOKEN", "JWT_SIGNATURE_EXPIRED", "JWT_DECODE_ERROR"].includes(code),
			)
		) {
			write(names.refresh, "", 0);
		}
		return false;
	}
	if (!result.token || !canRequestUser(result.token, api, serverTime)) return false;
	write(names.access, result.token, ACCESS_TOKEN_MAX_AGE);
	return read(names.access) === result.token;
}

async function requestToken(api: string, refreshToken: string) {
	const res = await fetch(api, {
		method: "POST",
		cache: "no-store",
		credentials: "omit",
		redirect: "error",
		referrerPolicy: "no-referrer",
		signal: AbortSignal.timeout(5_000),
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ query: RefreshStorefrontSessionDocument.toString(), variables: { refreshToken } }),
	});
	if (!res.ok) return null;
	const body = (await res.json()) as { data?: RefreshStorefrontSessionMutation; errors?: unknown[] };
	return body.errors?.length ? null : body.data?.tokenRefresh;
}

// Only explicitly rejected or signed-out sessions should fall back to the login form.
export function hasRenewalCookie(): boolean {
	const api = process.env.NEXT_PUBLIC_SALEOR_API_URL;
	try {
		return Boolean(api && read(sessionCookieNames(api).refresh));
	} catch {
		return false;
	}
}

let pending: Promise<boolean> | undefined;

/** One refresh and one router update for the header, login and account shell together. */
export function renewSession(onSuccess: () => void, serverTime = Date.now()) {
	return (pending ??= (async () => {
		try {
			const renewed = navigator.locks
				? await navigator.locks.request("maky:session-renewal", { signal: AbortSignal.timeout(6_000) }, () =>
						renew(serverTime),
					)
				: await renew(serverTime);
			if (renewed) onSuccess();
			return renewed;
		} catch {
			return false;
		}
	})().finally(() => {
		pending = undefined;
	}));
}
