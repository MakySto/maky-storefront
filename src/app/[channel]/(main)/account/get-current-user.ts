import { cache } from "react";
import { CurrentUserProfileDocument, type CurrentUserProfileQuery } from "@/gql/graphql";
import { storefrontSession, storefrontUser } from "@/lib/auth/storefront-session";
import { executeAuthenticatedGraphQL } from "@/lib/graphql";
import { accountReadOptions } from "./account-read";

export type AccountUser = NonNullable<CurrentUserProfileQuery["me"]>;

type AccountProfile =
	| { state: "active"; user: AccountUser }
	| { state: "guest" | "renew" | "unavailable"; user: null };

/**
 * Fetch the current user profile, memoized per request via React cache().
 * The layout calls this for auth gating; child pages call it too at zero
 * extra cost -- React deduplicates within the same server render.
 */
export const getAccountProfile = cache(async (): Promise<AccountProfile> => {
	const state = await storefrontSession();
	if (state !== "active") return { state, user: null };

	const result = await executeAuthenticatedGraphQL(CurrentUserProfileDocument, accountReadOptions());
	if (!result.ok) return { state: "unavailable", user: null };
	const user = result.data.me;
	if (user !== null) {
		if (!user?.id || !user.email || !Array.isArray(user.addresses)) {
			return { state: "unavailable", user: null };
		}
		return { state: "active", user };
	}

	// With a usable access cookie, show a sign-in form only if both reads agree.
	// storefrontUser shares the header's request, and is only needed for a null profile.
	const header = await storefrontUser();
	return { state: header.user || header.unavailable ? "unavailable" : "guest", user: null };
});

export async function getCurrentUser(): Promise<AccountUser | null> {
	return (await getAccountProfile()).user;
}
