import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	executeAuthenticatedGraphQL: vi.fn(),
	revalidateStorefrontBrowsePath: vi.fn(),
	revalidateStorefrontChrome: vi.fn(),
	clearCheckoutCookieByValue: vi.fn(),
	lookup: vi.fn(),
}));

vi.mock("@/lib/graphql", () => ({
	executeAuthenticatedGraphQL: mocks.executeAuthenticatedGraphQL,
}));

vi.mock("@/lib/auth/revalidate-storefront-chrome", () => ({
	revalidateStorefrontBrowsePath: mocks.revalidateStorefrontBrowsePath,
	revalidateStorefrontChrome: mocks.revalidateStorefrontChrome,
}));

vi.mock("@/lib/checkout", () => ({
	clearCheckoutCookieByValue: mocks.clearCheckoutCookieByValue,
	lookup: mocks.lookup,
}));

import { deleteCartLine, updateCartLineQuantity } from "./actions";

const checkout = (lines: Array<{ id: string; quantity?: number }> = [{ id: "line-1" }]) => ({
	id: "checkout-1",
	lines,
	channel: { slug: "sk-eur" },
});

describe("cart line actions", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("does not revalidate or report success after a transport failure", async () => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValue({
			ok: false,
			error: { type: "network", message: "offline", isRetryable: true },
		});

		await expect(updateCartLineQuantity("sk-eur", "checkout-1", "line-1", 2)).resolves.toEqual({
			ok: false,
		});
		expect(mocks.revalidateStorefrontBrowsePath).not.toHaveBeenCalled();
		expect(mocks.revalidateStorefrontChrome).not.toHaveBeenCalled();
	});

	it("does not revalidate a Saleor domain rejection", async () => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValue({
			ok: true,
			data: {
				checkoutLinesUpdate: {
					checkout: checkout(),
					errors: [{ field: "quantity", message: "Only one left", code: "INSUFFICIENT_STOCK" }],
				},
			},
		});

		await expect(updateCartLineQuantity("sk-eur", "checkout-1", "line-1", 2)).resolves.toEqual({
			ok: false,
			reason: "out-of-stock",
		});
		expect(mocks.revalidateStorefrontBrowsePath).not.toHaveBeenCalled();

		mocks.executeAuthenticatedGraphQL.mockResolvedValue({
			ok: true,
			data: {
				checkoutLinesUpdate: {
					checkout: checkout(),
					errors: [{ field: "lines", message: "Something else", code: "GRAPHQL_ERROR" }],
				},
			},
		});
		await expect(updateCartLineQuantity("sk-eur", "checkout-1", "line-1", 2)).resolves.toEqual({
			ok: false,
		});
		expect(mocks.revalidateStorefrontBrowsePath).not.toHaveBeenCalled();
	});

	it.each([
		["INSUFFICIENT_STOCK", "out-of-stock"],
		["QUANTITY_GREATER_THAN_LIMIT", "quantity-limit"],
	])("confirms the original quantity from the matching line after %s", async (code, reason) => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValueOnce({
			ok: true,
			data: {
				checkoutLinesUpdate: {
					checkout: checkout([
						{ id: "other", quantity: 3 },
						{ id: "line-1", quantity: 1 },
					]),
					errors: [{ code }],
				},
			},
		});
		await expect(updateCartLineQuantity("sk-eur", "checkout-1", "line-1", 2, 1)).resolves.toEqual({
			ok: false,
			reason,
			unchangedQuantity: 1,
		});
		expect(mocks.lookup).not.toHaveBeenCalled();
		expect(mocks.revalidateStorefrontBrowsePath).not.toHaveBeenCalled();
	});

	it("checks once when a refused mutation omits the checkout and never retries the write", async () => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValueOnce({
			ok: true,
			data: { checkoutLinesUpdate: { checkout: null, errors: [{ code: "INSUFFICIENT_STOCK" }] } },
		});
		mocks.lookup.mockResolvedValueOnce({
			status: "found",
			checkout: checkout([{ id: "line-1", quantity: 1 }]),
		});
		await expect(updateCartLineQuantity("sk-eur", "checkout-1", "line-1", 2, 1)).resolves.toEqual({
			ok: false,
			reason: "out-of-stock",
			unchangedQuantity: 1,
		});
		expect(mocks.lookup).toHaveBeenCalledExactlyOnceWith("checkout-1", {
			retry: false,
			signal: expect.any(AbortSignal),
		});
		expect(mocks.executeAuthenticatedGraphQL).toHaveBeenCalledTimes(1);
	});

	it("preserves the specific refusal when the confirmation read fails", async () => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValueOnce({
			ok: true,
			data: { checkoutLinesUpdate: { checkout: null, errors: [{ code: "QUANTITY_GREATER_THAN_LIMIT" }] } },
		});
		mocks.lookup.mockRejectedValueOnce(new Error("timeout"));
		await expect(updateCartLineQuantity("sk-eur", "checkout-1", "line-1", 2, 1)).resolves.toEqual({
			ok: false,
			reason: "quantity-limit",
		});
		expect(mocks.revalidateStorefrontBrowsePath).not.toHaveBeenCalled();
	});

	it.each([{ lines: [] }, { lines: [{ id: "line-1", quantity: 3 }] }])(
		"refreshes the cart when another tab left it with $lines",
		async ({ lines }) => {
			mocks.executeAuthenticatedGraphQL.mockResolvedValueOnce({
				ok: true,
				data: {
					checkoutLinesUpdate: { checkout: checkout(lines), errors: [{ code: "INSUFFICIENT_STOCK" }] },
				},
			});
			await expect(updateCartLineQuantity("sk-eur", "checkout-1", "line-1", 2, 1)).resolves.toEqual({
				ok: false,
				reason: "out-of-stock",
			});
			expect(mocks.revalidateStorefrontBrowsePath).toHaveBeenCalledWith("sk-eur", "/cart");
			expect(mocks.revalidateStorefrontChrome).toHaveBeenCalledWith("sk-eur");
		},
	);

	it("revalidates both cart content and storefront chrome after a confirmed update", async () => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValue({
			ok: true,
			data: { checkoutLinesUpdate: { checkout: checkout(), errors: [] } },
		});

		await expect(updateCartLineQuantity("sk-eur", "checkout-1", "line-1", 2)).resolves.toEqual({
			ok: true,
		});
		expect(mocks.revalidateStorefrontBrowsePath).toHaveBeenCalledWith("sk-eur", "/cart");
		expect(mocks.revalidateStorefrontChrome).toHaveBeenCalledWith("sk-eur");
	});

	it("clears the checkout cookie only after a confirmed deletion empties the cart", async () => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValue({
			ok: true,
			data: { checkoutLinesDelete: { checkout: checkout([]), errors: [] } },
		});

		await expect(deleteCartLine("sk-eur", "checkout-1", "line-1")).resolves.toEqual({ ok: true });
		expect(mocks.clearCheckoutCookieByValue).toHaveBeenCalledWith("checkout-1");
		expect(mocks.revalidateStorefrontBrowsePath).toHaveBeenCalledWith("sk-eur", "/cart");
	});

	it("keeps the checkout cookie and cache intact after a rejected deletion", async () => {
		mocks.executeAuthenticatedGraphQL.mockResolvedValue({
			ok: true,
			data: {
				checkoutLinesDelete: {
					checkout: checkout(),
					errors: [{ field: "linesIds", message: "Line not found", code: "GRAPHQL_ERROR" }],
				},
			},
		});

		await expect(deleteCartLine("sk-eur", "checkout-1", "line-1")).resolves.toEqual({ ok: false });
		expect(mocks.clearCheckoutCookieByValue).not.toHaveBeenCalled();
		expect(mocks.revalidateStorefrontBrowsePath).not.toHaveBeenCalled();
	});

	it("says that a payment in progress refused the change, and changes nothing else", async () => {
		// Contract MAKY-B2B-V1 revision 2: the lines of a checkout with a started payment cannot change. The cart line
		// offers the way out of that payment instead of "try again".
		const locked = [
			{ code: "INSUFFICIENT_STOCK" },
			{ field: "lines", message: "locked", code: "B2B_CHECKOUT_LOCKED" },
		];
		mocks.executeAuthenticatedGraphQL.mockResolvedValueOnce({
			ok: true,
			data: { checkoutLinesUpdate: { checkout: null, errors: locked } },
		});
		await expect(updateCartLineQuantity("sk-eur", "checkout-1", "line-1", 2, 1)).resolves.toEqual({
			ok: false,
			reason: "payment-locked",
		});
		expect(mocks.lookup).not.toHaveBeenCalled();
		mocks.executeAuthenticatedGraphQL.mockResolvedValueOnce({
			ok: true,
			data: { checkoutLinesDelete: { checkout: checkout(), errors: locked } },
		});
		await expect(deleteCartLine("sk-eur", "checkout-1", "line-1")).resolves.toEqual({
			ok: false,
			reason: "payment-locked",
		});
		expect(mocks.clearCheckoutCookieByValue).not.toHaveBeenCalled();
		expect(mocks.revalidateStorefrontBrowsePath).not.toHaveBeenCalled();
	});
});
