import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CurrentUserProfileDocument } from "@/gql/graphql";
import { getAccountProfile } from "./get-current-user";

const { query, session, header } = vi.hoisted(() => ({ query: vi.fn(), session: vi.fn(), header: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ executeAuthenticatedGraphQL: query }));
vi.mock("@/lib/auth/storefront-session", () => ({ storefrontSession: session, storefrontUser: header }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/ui/atoms/link-with-channel", () => ({ LinkWithChannel: () => null }));
vi.mock("@/ui/components/account/account-unavailable", () => ({
	AccountUnavailable: ({ reason }: { reason?: string }) =>
		reason === "orders" ? "orders-unavailable" : "profile-unavailable",
}));

const profile = { id: "A", firstName: "Alice", email: "alice@example.test", addresses: [] };
const success = (me: unknown) => ({ ok: true, data: { me } });
const failed = { ok: false, error: { type: "http", statusCode: 503 } };

beforeEach(() => {
	vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", "https://api.example.test/graphql/");
	vi.stubEnv("NEXT_PUBLIC_DEFAULT_CHANNEL", "sk-eur");
	session.mockResolvedValue("active");
});
afterEach(() => {
	vi.resetAllMocks();
	vi.unstubAllEnvs();
});

describe("customer account during a partial outage", () => {
	it.each(["guest", "renew"])("skips private reads while the session is %s", async (state) => {
		session.mockResolvedValue(state);
		expect(await getAccountProfile()).toEqual({ state, user: null });
		expect(query).not.toHaveBeenCalled();
		expect(header).not.toHaveBeenCalled();
	});

	it("keeps a valid profile independent of the header, with one bounded read", async () => {
		query.mockResolvedValue(success(profile));
		expect(await getAccountProfile()).toEqual({ state: "active", user: profile });
		expect(header).not.toHaveBeenCalled();
		expect(query).toHaveBeenCalledExactlyOnceWith(CurrentUserProfileDocument, {
			cache: "no-cache",
			retry: false,
			signal: expect.any(AbortSignal),
		});
	});

	it.each([failed, success({ id: "A" })])(
		"offers a retry on a failed or incomplete profile read (%#)",
		async (result) => {
			query.mockResolvedValue(result);
			expect(await getAccountProfile()).toEqual({ state: "unavailable", user: null });
			expect(header).not.toHaveBeenCalled();
		},
	);

	it.each([
		{ user: profile, unavailable: false, expected: "unavailable" },
		{ user: null, unavailable: true, expected: "unavailable" },
		{ user: null, unavailable: false, expected: "guest" },
	])(
		"resolves a null profile to $expected when the header returns $user ($unavailable)",
		async ({ user, unavailable, expected }) => {
			query.mockResolvedValue(success(null));
			header.mockResolvedValue({ user, unavailable });
			expect(await getAccountProfile()).toEqual({ state: expected, user: null });
		},
	);
});

describe("order history", () => {
	const params = Promise.resolve({ channel: "sk-eur", number: "123" });
	const searchParams = Promise.resolve({});
	it.each([
		{ name: "unavailable", result: failed, message: "orders-unavailable" },
		{ name: "missing", result: success({ id: "A", orders: null }), message: "orders-unavailable" },
		{
			name: "incomplete",
			result: success({ id: "A", orders: { edges: {} } }),
			message: "orders-unavailable",
		},
		{
			name: "empty",
			result: success({ id: "A", orders: { edges: [], totalCount: 0 } }),
			message: "orders.empty",
		},
	])("distinguishes $name orders on the overview, orders page and detail", async ({ result, message }) => {
		const { default: overview } = await import("./page");
		const { default: list } = await import("./orders/page");
		const { default: detail } = await import("./orders/[number]/page");
		query.mockImplementation(async (doc) => (doc === CurrentUserProfileDocument ? success(profile) : result));
		const dashboard = renderToStaticMarkup(await overview({ params }));
		const history = renderToStaticMarkup(await list({ params, searchParams }));
		for (const markup of [dashboard, history]) {
			expect(markup).toContain(message);
			expect(markup).not.toContain(message === "orders.empty" ? "orders-unavailable" : "orders.empty");
		}
		if (message === "orders.empty") {
			await expect(detail({ params })).rejects.toThrow(/404/);
		} else {
			expect(renderToStaticMarkup(await detail({ params }))).toContain("orders-unavailable");
		}
		expect(query).toHaveBeenCalledTimes(4);
	});
});
