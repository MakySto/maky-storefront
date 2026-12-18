import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The verification screen's lookup of an order whose answer was lost (`findPlacedOrderAction`).
 * It may find an order; it must never place one. Saleor's `checkoutComplete` returns the order of a checkout
 * that no longer exists, so the mutation is sent only when Saleor's own read no longer returns the checkout.
 * MOCKS: the Saleor transport (answers by the document asked) and the translator; nothing leaves the process.
 */

const { executePublicGraphQL, after } = vi.hoisted(() => ({ executePublicGraphQL: vi.fn(), after: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL, executeAuthenticatedGraphQL: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("next/server", () => ({ after }));
vi.mock("@/checkout/lib/server/resolve-fallback-locale", () => ({
	resolveFallbackLocale: async () => "sk-SK",
}));

const { findPlacedOrderAction } = await import("./actions");

const ID = "Q2hlY2tvdXQ6MTIzNDU2Nzg=";
const isComplete = (document: unknown) => String(document).includes("checkoutComplete");
const completions = () => executePublicGraphQL.mock.calls.filter(([document]) => isComplete(document));

type Read = { ok: true; data: { checkout: unknown } } | { ok: false; error: { message: string } };
type Completion =
	| { ok: true; data: { checkoutComplete: unknown } }
	| { ok: false; error: { message: string } };

function saleor(read: Read, completion?: Completion) {
	executePublicGraphQL.mockImplementation(async (document: unknown) => {
		if (isComplete(document)) {
			if (!completion) throw new Error("checkoutComplete must not be sent here");
			return completion;
		}
		return read;
	});
}

const openCheckout = { id: ID, channel: { slug: "sk-eur" }, authorizeStatus: "NONE", chargeStatus: "NONE" };
const gone: Read = { ok: true, data: { checkout: null } };
const errors = (...codes: string[]) => ({
	ok: true as const,
	data: {
		checkoutComplete: {
			order: null,
			errors: codes.map((code) => ({ code, field: "id", message: "Saleor says so" })),
		},
	},
});

beforeEach(() => {
	executePublicGraphQL.mockReset();
	after.mockReset();
});

describe("findPlacedOrderAction", () => {
	it("hands back a checkout that still exists and completes nothing", async () => {
		saleor({ ok: true, data: { checkout: openCheckout } });
		expect(await findPlacedOrderAction(ID, "sk")).toEqual({ status: "open", checkout: openCheckout });
		expect(completions()).toHaveLength(0);
	});

	it("completes nothing when the checkout could not be read", async () => {
		saleor({ ok: false, error: { message: "timeout" } });
		expect(await findPlacedOrderAction(ID, "sk")).toEqual({ status: "unknown" });
		expect(completions()).toHaveLength(0);
	});

	it.each([
		{},
		{ checkout: undefined },
		{ checkout: false },
		{ checkout: {} },
		{ checkout: { ...openCheckout, id: "other" } },
	])("does not complete on invalid checkout data %j", async (data) => {
		executePublicGraphQL.mockResolvedValue({ ok: true, data });
		expect(await findPlacedOrderAction(ID, "sk")).toEqual({ status: "unknown" });
		expect(completions()).toHaveLength(0);
		expect(after).not.toHaveBeenCalled();
	});

	it("finds the order Saleor made from a checkout it no longer has", async () => {
		saleor(gone, {
			ok: true,
			data: { checkoutComplete: { order: { id: "order-1", channel: { slug: "sk-eur" } }, errors: [] } },
		});
		expect(await findPlacedOrderAction(ID, "sk")).toEqual({ status: "placed", orderId: "order-1" });
		expect(completions()).toHaveLength(1);
		expect(completions()[0][1]).toMatchObject({ variables: { checkoutId: ID } });
		// The cart cookie and the cart's cached pages are let go, as after any placed order.
		expect(after).toHaveBeenCalledTimes(1);
	});

	it("says that neither a checkout nor an order exists when Saleor answers not found", async () => {
		saleor(gone, errors("NOT_FOUND"));
		expect(await findPlacedOrderAction(ID, "sk")).toEqual({ status: "gone" });
		expect(after).not.toHaveBeenCalled();
	});

	it.each([
		["a channel that was switched off", errors("CHANNEL_INACTIVE")],
		["an id Saleor cannot read", errors("GRAPHQL_ERROR")],
		["not found next to another refusal", errors("NOT_FOUND", "INVALID")],
		["an answer without an order and without a refusal", errors()],
		["no payload", { ok: true as const, data: { checkoutComplete: null } }],
		["a request that failed", { ok: false as const, error: { message: "timeout" } }],
	])("stays unknown on %s", async (_name, completion) => {
		saleor(gone, completion);
		expect(await findPlacedOrderAction(ID, "sk")).toEqual({ status: "unknown" });
		expect(after).not.toHaveBeenCalled();
	});
});
