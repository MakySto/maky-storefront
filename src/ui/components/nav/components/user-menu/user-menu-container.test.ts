import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CurrentUserDocument } from "@/gql/graphql";
import { encodeCookieName } from "@/lib/auth/constants";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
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

	it.each([access, refresh, "legacy_saleor_auth_module_refresh_token"])(
		"keeps the user private to the request with %s",
		async (cookie) => {
			const me = { id: "buyer" };
			mocks.request.mockResolvedValueOnce({ ok: true, data: { me } });
			const [user, guest] = await Promise.all([visit({ [cookie]: "token" }), visit({ "maky-market": "sk" })]);
			expect(mocks.request).toHaveBeenCalledExactlyOnceWith(CurrentUserDocument, { cache: "no-cache" });
			expect(user.type).toBe(UserMenu);
			expect(user.props.user).toEqual(me);
			expect(guest.type).toBe(LinkWithChannel);
		},
	);

	it("falls back to the login link on an expired session without retrying", async () => {
		mocks.request.mockResolvedValueOnce({ ok: false, error: { message: "expired" } });
		expect((await visit({ [access]: "expired" })).type).toBe(LinkWithChannel);
		expect(mocks.request).toHaveBeenCalledOnce();
	});
});
