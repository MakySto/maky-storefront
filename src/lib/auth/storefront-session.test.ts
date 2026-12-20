import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canRequestUser, sessionCookieNames } from "./storefront-tokens";
import { storefrontSession } from "./storefront-session";

const { jar } = vi.hoisted(() => ({ jar: new Map<string, string>() }));
vi.mock("next/headers", () => ({
	cookies: async () => ({
		get(name: string) {
			return { value: jar.get(name) };
		},
		set(name: string, value: string) {
			jar.set(name, value);
		},
		delete(name: string) {
			jar.delete(name);
		},
	}),
}));
vi.mock("@/lib/graphql", () => ({ executeAuthenticatedGraphQL: vi.fn() }));

const api = "https://shop.example/graphql/";
const names = sessionCookieNames(api);
const wire = vi.fn();
function token(ttl: number) {
	return (
		"test." +
		Buffer.from(JSON.stringify({ iss: api, exp: Math.floor(Date.now() / 1000) + ttl })).toString(
			"base64url",
		) +
		".test"
	);
}

describe("storefront gate against the installed Saleor SDK", () => {
	beforeEach(() => {
		vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", api);
		vi.stubGlobal("fetch", wire);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
		wire.mockReset();
		jar.clear();
	});

	it("follows actual server sign-in, authorization, expiry and sign-out without guessing legacy names", async () => {
		const { getServerAuthClient } = await import("./server");
		const client = await getServerAuthClient();
		const access = token(900);
		const refresh = token(604800);
		wire.mockResolvedValueOnce(
			Response.json({
				data: { tokenCreate: { token: access, refreshToken: refresh, errors: [], user: null } },
			}),
		);
		await client.signIn({ email: "shopper@example.test", password: "fixture" });
		expect(jar.get(names.access)).toBe(access);
		expect(jar.get(names.refresh)).toBe(refresh);
		expect(await storefrontSession()).toBe("active");
		wire.mockResolvedValueOnce(Response.json({ data: { me: null } }));
		await client.fetchWithAuth(api);
		expect(wire.mock.calls[1][1].headers.Authorization).toBe("Bearer " + access);
		jar.delete(names.access);
		expect(await storefrontSession()).toBe("renew");
		expect(wire).toHaveBeenCalledTimes(2);
		client.signOut();
		expect(await storefrontSession()).toBe("guest");
		// The SDK keeps only its signed-out marker, never either token.
		expect([...jar.values()]).toEqual(["signedOut"]);
	});

	it("never queries with unreadable or nearly expired credentials", () => {
		for (const value of [undefined, "", "garbage", "x.@@.x", token(-20), token(2)]) {
			expect(canRequestUser(value, api)).toBe(false);
		}
		expect(canRequestUser(token(60), api)).toBe(true);
	});
});
