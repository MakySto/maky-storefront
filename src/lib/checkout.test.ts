import { beforeEach, describe, expect, it, vi } from "vitest";

const { executeAuthenticatedGraphQL, cookies } = vi.hoisted(() => ({
	executeAuthenticatedGraphQL: vi.fn(),
	cookies: vi.fn(),
}));

vi.mock("@/lib/graphql", () => ({ executeAuthenticatedGraphQL }));
vi.mock("next/headers", () => ({ cookies }));

import { clearCheckoutCookieByValue, findOrCreate, lookup } from "./checkout";

const CHECKOUT = { id: "Q2hlY2tvdXQ6MQ==", lines: [], totalPrice: {} };

/** A transport failure, as `executeAuthenticatedGraphQL` reports one. */
const transportFailure = (message: string) => ({
	ok: false as const,
	error: { type: "network", message, isRetryable: true },
});

beforeEach(() => {
	vi.clearAllMocks();
	cookies.mockResolvedValue({ get: () => undefined, set: vi.fn(), delete: vi.fn(), getAll: () => [] });
});

describe("clearCheckoutCookieByValue", () => {
	it("deletes only the cookie that still points at the completed checkout", async () => {
		const deleteCookie = vi.fn();
		cookies.mockResolvedValue({
			getAll: () => [
				{ name: "checkoutId-sk-eur", value: "new-checkout" },
				{ name: "checkoutId-cz-czk", value: "completed-checkout" },
			],
			delete: deleteCookie,
		});

		await clearCheckoutCookieByValue("completed-checkout");

		expect(deleteCookie).toHaveBeenCalledOnce();
		expect(deleteCookie).toHaveBeenCalledWith("checkoutId-cz-czk");
	});

	it("keeps a newer cart when a delayed action finishes for the old checkout", async () => {
		const deleteCookie = vi.fn();
		cookies.mockResolvedValue({
			getAll: () => [{ name: "checkoutId-sk-eur", value: "new-checkout" }],
			delete: deleteCookie,
		});

		await clearCheckoutCookieByValue("old-checkout");

		expect(deleteCookie).not.toHaveBeenCalled();
	});
});

/**
 * `null` used to mean both "Saleor says this checkout is gone" and "we could not
 * ask", and `findOrCreate` acted on the second as though it were the first.
 */
describe("lookup", () => {
	it("reports found when Saleor returns the checkout", async () => {
		executeAuthenticatedGraphQL.mockResolvedValue({ ok: true, data: { checkout: CHECKOUT } });

		await expect(lookup("Q2hlY2tvdXQ6MQ==")).resolves.toEqual({ status: "found", checkout: CHECKOUT });
	});

	it("hands each line on with the one photograph it shows, never with a hidden one's address", async () => {
		const row = (id: string, hidden = "") => ({
			url: `https://cdn.maky.store/products/${id}.jpg`,
			type: "IMAGE",
			metadata: [{ key: "cfm_hidden_at", value: hidden }],
		});
		const line = (...media: object[]) => ({
			id: "line",
			quantity: 1,
			variant: { id: "v", name: "", product: { id: "p", name: "Box", media } },
		});
		const hidden = row("new", "2027-01-15T09:30:00Z");
		const lines = [line(hidden, row("old"), row("second")), line(hidden), { id: "gone", quantity: 1 }];
		executeAuthenticatedGraphQL.mockResolvedValue({ ok: true, data: { checkout: { ...CHECKOUT, lines } } });

		await expect(lookup("Q2hlY2tvdXQ6MQ==")).resolves.toEqual({
			status: "found",
			checkout: { ...CHECKOUT, lines: [line(row("old")), line(), lines[2]] },
		});
	});

	it("reports not-found only when Saleor actually answered", async () => {
		executeAuthenticatedGraphQL.mockResolvedValue({ ok: true, data: { checkout: null } });

		await expect(lookup("Q2hlY2tvdXQ6MQ==")).resolves.toEqual({ status: "not-found" });
	});

	it("reports upstream-error for a transport failure — never not-found", async () => {
		// The whole distinction. A timeout is not evidence about the checkout.
		executeAuthenticatedGraphQL.mockResolvedValue(transportFailure("Request timed out"));

		await expect(lookup("Q2hlY2tvdXQ6MQ==")).resolves.toEqual({
			status: "upstream-error",
			reason: "Request timed out",
		});
	});

	it("treats an empty id as nothing to find, not as an outage", async () => {
		await expect(lookup("")).resolves.toEqual({ status: "not-found" });
		expect(executeAuthenticatedGraphQL).not.toHaveBeenCalled();
	});
});

describe("findOrCreate", () => {
	it("returns the existing checkout without creating anything", async () => {
		executeAuthenticatedGraphQL.mockResolvedValue({ ok: true, data: { checkout: CHECKOUT } });

		await expect(findOrCreate({ channel: "sk-eur", checkoutId: CHECKOUT.id })).resolves.toEqual({
			status: "ready",
			checkout: CHECKOUT,
			created: false,
		});
		expect(executeAuthenticatedGraphQL).toHaveBeenCalledTimes(1);
	});

	it("NEVER creates a replacement when the lookup failed upstream", async () => {
		// The defect. One `checkoutCreate` here means the shopper's basket has just
		// been replaced by an empty one because Saleor was briefly unreachable.
		executeAuthenticatedGraphQL.mockResolvedValue(transportFailure("Request timed out"));

		await expect(findOrCreate({ channel: "sk-eur", checkoutId: CHECKOUT.id })).resolves.toEqual({
			status: "unavailable",
			reason: "Request timed out",
		});
		// Exactly one call: the lookup. No create followed it.
		expect(executeAuthenticatedGraphQL).toHaveBeenCalledTimes(1);
	});

	it("creates exactly one replacement for a CONFIRMED not-found", async () => {
		executeAuthenticatedGraphQL
			.mockResolvedValueOnce({ ok: true, data: { checkout: null } })
			.mockResolvedValueOnce({ ok: true, data: { checkoutCreate: { checkout: CHECKOUT } } });

		await expect(findOrCreate({ channel: "sk-eur", checkoutId: "stale" })).resolves.toEqual({
			status: "ready",
			checkout: CHECKOUT,
			created: true,
		});
		expect(executeAuthenticatedGraphQL).toHaveBeenCalledTimes(2);
	});

	it("creates a first checkout when there is no cookie at all", async () => {
		executeAuthenticatedGraphQL.mockResolvedValue({
			ok: true,
			data: { checkoutCreate: { checkout: CHECKOUT } },
		});

		const result = await findOrCreate({ channel: "sk-eur" });

		expect(result).toMatchObject({ status: "ready", created: true });
		expect(executeAuthenticatedGraphQL).toHaveBeenCalledTimes(1);
	});

	it("reports unavailable rather than ready when the create itself fails", async () => {
		executeAuthenticatedGraphQL.mockResolvedValue(transportFailure("socket hang up"));

		await expect(findOrCreate({ channel: "sk-eur" })).resolves.toEqual({
			status: "unavailable",
			reason: "socket hang up",
		});
	});

	it("does not call a create that answered without a checkout a success", async () => {
		executeAuthenticatedGraphQL.mockResolvedValue({ ok: true, data: { checkoutCreate: { checkout: null } } });

		expect((await findOrCreate({ channel: "sk-eur" })).status).toBe("unavailable");
	});
});
