import { encodeCookieName } from "./constants";

/** Only the two cookies the installed Saleor client will actually read for this API. */
export function sessionCookieNames(api: string) {
	return {
		access: encodeCookieName(api + "+saleor_auth_access_token"),
		refresh: encodeCookieName(api + "+saleor_auth_module_refresh_token"),
	};
}

/**
 * Scheduling hint only. The SDK needs the same issuer, and refreshes within 2 s
 * of expiry. Leave room for the request queue too. Only Saleor can authenticate
 * a customer, so a usable token must still be confirmed by a private me query.
 */
export function canRequestUser(token: string | undefined, api: string, now = Date.now()): boolean {
	if (!token) return false;
	try {
		const part = token.split(".")[1];
		const { iss, exp } = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as {
			iss?: unknown;
			exp?: unknown;
		};
		return iss === api && typeof exp === "number" && exp * 1000 > now + 5_000;
	} catch {
		return false;
	}
}
