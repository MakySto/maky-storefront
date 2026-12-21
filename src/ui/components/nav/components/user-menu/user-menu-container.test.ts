import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CurrentUserDocument, RefreshStorefrontSessionDocument } from "@/gql/graphql";
import { encodeCookieName } from "@/lib/auth/constants";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { SessionRenewal } from "@/ui/components/auth/session-renewal";
import { UserMenu } from "./user-menu";
import { UserMenuContainer } from "./user-menu-container";

const mocks = vi.hoisted(() => ({ cookies: vi.fn(), request: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/graphql", () => ({ executeAuthenticatedGraphQL: mocks.request }));
vi.mock("./user-menu", () => ({ UserMenu: vi.fn() }));
vi.mock("@/ui/atoms/link-with-channel", () => ({ LinkWithChannel: vi.fn() }));

const api = "https://shop.example/graphql/";
const access = encodeCookieName(api + "+saleor_auth_access_token");
const refresh = encodeCookieName(api + "+saleor_auth_module_refresh_token");
function token(ttl: number, iss = api) {
	const payload = Buffer.from(JSON.stringify({ iss, exp: Math.floor(Date.now() / 1000) + ttl })).toString(
		"base64url",
	);
	return "test." + payload + ".test";
}
const render = () => UserMenuContainer({ channel: "sk-eur" });

function visit(values: Record<string, string>) {
	const cookies = Object.entries(values).map(([name, value]) => ({ name, value }));
	mocks.cookies.mockResolvedValueOnce({
		get: (name: string) => cookies.find((cookie) => cookie.name === name),
		getAll: () => cookies,
	});
	return render();
}

describe("header account lookup", () => {
	beforeEach(() => {
		vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", api);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.resetAllMocks();
	});

	it("renders a login link without asking Saleor for guests or during prerendering", async () => {
		mocks.cookies.mockRejectedValueOnce(new Error("static"));
		for (const menu of [
			await render(),
			await visit({}),
			await visit({ "maky-market": "sk" }),
			await visit({ "maky-garage": "car", checkoutId: "cart", [access]: "", [refresh]: "" }),
		]) {
			expect(menu.type).toBe(LinkWithChannel);
			expect(menu.props.href).toBe("/sk/login");
		}
		expect(mocks.request).not.toHaveBeenCalled();
	});

	it("asks once with a deadline for the current visitor, never for a concurrent guest", async () => {
		const me = { id: "buyer" };
		mocks.request.mockResolvedValueOnce({ ok: true, data: { me } });
		const [user, guest] = await Promise.all([
			visit({ [access]: token(900) }),
			visit({ "maky-market": "sk" }),
		]);
		expect(mocks.request).toHaveBeenCalledExactlyOnceWith(CurrentUserDocument, {
			cache: "no-cache",
			retry: false,
			signal: expect.any(AbortSignal),
		});
		expect(user.type).toBe(UserMenu);
		expect(user.props.user).toEqual(me);
		expect(guest.type).toBe(LinkWithChannel);
	});

	it("defers a renewal to the browser without exposing the refresh token in props", async () => {
		for (const value of ["", token(-1), token(1), "malformed"]) {
			const menu = await visit({ [access]: value, [refresh]: "private-marker" });
			expect(menu.type).toBe(SessionRenewal);
			expect(menu.props.pending.props).toMatchObject({ href: "/sk/account", "aria-busy": "true" });
			expect(menu.props.unavailable.props).toMatchObject({ href: "/sk/account", title: "unavailable" });
			expect(menu.props.children.props.href).toBe("/sk/login");
			expect(SessionRenewal(menu.props).props.query).toBe(RefreshStorefrontSessionDocument.toString());
			expect(JSON.stringify(menu.props)).not.toContain("private-marker");
		}
		expect(mocks.request).not.toHaveBeenCalled();
	});

	it("ignores expired access without refresh, other API markers and invalid access", async () => {
		for (const values of [
			{ [access]: token(-1) },
			{ [access]: "garbage" },
			{ [access]: token(900, "https://other.invalid/") },
			{ legacy_saleor_auth_module_refresh_token: "dummy" },
		]) {
			expect((await visit(values)).type).toBe(LinkWithChannel);
		}
		expect(mocks.request).not.toHaveBeenCalled();
	});

	it("offers a neutral account recheck on an upstream error without retrying automatically", async () => {
		mocks.request.mockResolvedValueOnce({ ok: false, error: { message: "unavailable" } });
		const menu = await visit({ [access]: token(900), [refresh]: "renewable" });
		expect(menu.type).toBe("a");
		expect(menu.props).toMatchObject({ href: "/sk/account", title: "unavailable" });
		expect(JSON.stringify(menu.props)).not.toContain("renewable");
		expect(mocks.request).toHaveBeenCalledOnce();
	});

	it("keeps the login link when Saleor confirms there is no user", async () => {
		mocks.request.mockResolvedValueOnce({ ok: true, data: { me: null } });
		const menu = await visit({ [access]: token(900) });
		expect(menu.type).toBe(LinkWithChannel);
		expect(menu.props.href).toBe("/sk/login");
		expect(mocks.request).toHaveBeenCalledOnce();
	});
});
