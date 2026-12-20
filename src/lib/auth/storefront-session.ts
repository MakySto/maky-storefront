import "server-only";

import { cache } from "react";
import { cookies } from "next/headers";
import { CurrentUserDocument } from "@/gql/graphql";
import { executeAuthenticatedGraphQL } from "@/lib/graphql";
import { canRequestUser, sessionCookieNames } from "./storefront-tokens";

/** Use the request's clock for both the SDK check and the browser, even on a device with skew. */
export const sessionCheckTime = cache(() => Date.now());

/**
 * Server components can read cookies but cannot persist an SDK refresh.
 * Decide once per render, including concurrently rendered account children.
 * Never pass a token across the server/client boundary.
 */
export const storefrontSession = cache(async (): Promise<"guest" | "renew" | "active"> => {
	const api = process.env.NEXT_PUBLIC_SALEOR_API_URL;
	if (!api) return "guest";
	const names = sessionCookieNames(api);
	try {
		const jar = await cookies();
		if (canRequestUser(jar.get(names.access)?.value, api, sessionCheckTime())) return "active";
		return jar.get(names.refresh)?.value ? "renew" : "guest";
	} catch {
		return "guest";
	}
});

/** Shared by the header and /login, never between requests. */
export const storefrontUser = cache(async () => {
	const state = await storefrontSession();
	if (state !== "active") return { state, user: null, unavailable: false };
	const result = await executeAuthenticatedGraphQL(CurrentUserDocument, {
		cache: "no-cache",
		retry: false,
		signal: AbortSignal.timeout(3_500),
	});
	return { state, user: result.ok ? result.data.me : null, unavailable: !result.ok };
});
