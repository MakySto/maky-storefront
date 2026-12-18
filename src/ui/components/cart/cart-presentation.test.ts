import { type ComponentType, type ReactNode, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import messages from "@/i18n/messages/sk-SK.json";
import { checkoutLineDisplay } from "@/lib/checkout-line-display";
import { CartProduct } from "./cart-product";
import { CartLineError } from "./cart-line-actions";
import { CartTotals } from "./cart-totals";
import { CartNotice } from "./cart-notice";
import * as cartContext from "./cart-context";
import { CheckoutLink } from "./checkout-link";

// In createElement the children are the third argument, outside the props object.
type WithChildren<T extends (props: never) => ReactNode> = ComponentType<Omit<Parameters<T>[0], "children">>;

const render = (children: ReactNode) =>
	renderToStaticMarkup(
		createElement(
			NextIntlClientProvider as WithChildren<typeof NextIntlClientProvider>,
			{ locale: "sk-SK", timeZone: "UTC", messages },
			children,
		),
	);
const money = (amount: number) => ({ amount, currency: "EUR" });

describe("cart page and drawer", () => {
	it.each(["cart", "drawer"] as const)(
		"shows each deduction once and leaves shipping open in %s",
		(surface) => {
			const html = render(
				createElement(CartTotals, {
					surface,
					locale: "sk-SK",
					summary: {
						subtotal: 100,
						discount: 10,
						voucherCode: "ZIMA",
						giftCard: 25,
						appliedDiscount: 0,
						lineTotals: [100],
						shippingState: "pending",
					},
					subtotal: money(90),
					total: money(65),
					shipping: money(0),
				}),
			);
			expect(html).toContain(messages.cart.shippingAtCheckout);
			expect(html).toContain(messages.cart.totalWithoutShipping);
			expect(html).toContain("100,00");
			expect(html).not.toContain("90,00");
			expect(html).toContain("ZIMA");
			expect(html).toContain(`data-testid="${surface}-discount"`);
			expect(html).toContain(`data-testid="${surface}-deduction"`);
			expect(html.match(/−\d+,\d+/g)).toEqual(["−10,00", "−25,00"]);
			expect(html).toContain("65,00");
		},
	);

	it("reports an already included discount in the drawer and shows the chosen delivery", () => {
		const html = render(
			createElement(CartTotals, {
				surface: "drawer",
				locale: "sk-SK",
				summary: {
					subtotal: 90,
					discount: 0,
					voucherCode: "ZIMA",
					giftCard: 0,
					appliedDiscount: 10,
					lineTotals: [90],
					shippingState: "chosen",
				},
				subtotal: money(90),
				total: money(95.99),
				shipping: money(5.99),
			}),
		);
		expect(html).toContain("drawer-discount-applied");
		expect(html).not.toContain("−10,00");
		expect(html).not.toContain(messages.cart.shippingAtCheckout);
		expect(html).toContain(messages.cart.total);
		expect(html).toContain("95,99");
	});

	// Until 2026-12-18 the price alone decided: a chosen pick-up for 0 € and goods that are not shipped both read
	// "calculated at checkout" and "total without shipping", as if nothing had been chosen.
	it.each(["cart", "drawer"] as const)(
		"tells a delivery for 0 € from one not chosen yet in %s",
		(surface) => {
			const totals = (shippingState: "pending" | "chosen" | "notRequired") =>
				render(
					createElement(CartTotals, {
						surface,
						locale: "sk-SK",
						summary: {
							subtotal: 100,
							discount: 0,
							voucherCode: null,
							giftCard: 0,
							appliedDiscount: 0,
							lineTotals: [100],
							shippingState,
						},
						subtotal: money(100),
						total: money(100),
						shipping: money(0),
					}),
				);

			const pending = totals("pending");
			expect(pending).toContain(messages.cart.shippingAtCheckout);
			expect(pending).toContain(messages.cart.totalWithoutShipping);

			const chosen = totals("chosen");
			expect(chosen).toContain(`data-testid="${surface}-shipping"`);
			expect(chosen).toContain("0,00");
			expect(chosen).not.toContain(messages.cart.shippingAtCheckout);
			expect(chosen).not.toContain(messages.cart.totalWithoutShipping);

			const notShipped = totals("notRequired");
			expect(notShipped).not.toContain(`data-testid="${surface}-shipping"`);
			expect(notShipped).not.toContain(messages.cart.shippingAtCheckout);
			expect(notShipped).not.toContain(messages.cart.totalWithoutShipping);

			// Only the label and amount are announced together, including when a free delivery is selected.
			for (const html of [pending, chosen, notShipped]) {
				expect(html.match(/aria-live=/g)).toHaveLength(1);
				const live = html.match(/<div aria-live="polite" aria-atomic="true"[^>]*>(.*?)<\/div>/)?.[1];
				expect(live).toContain(html === pending ? messages.cart.totalWithoutShipping : messages.cart.total);
				expect(live).toContain("100,00");
				expect(live).not.toContain(messages.cart.subtotal);
				expect(live).not.toContain(messages.cart.shippingAtCheckout);
			}
		},
	);

	it.each(["out-of-stock", "quantity-limit"] as const)(
		"explains %s at the minimum quantity and only confirms a matching quantity",
		(reason) => {
			const refused = (unchangedQuantity?: number) =>
				render(
					createElement(CartLineError, { failure: { ok: false, reason, unchangedQuantity }, quantity: 1 }),
				);
			const html = refused(1);
			expect(html).toContain('role="alert"');
			expect(html).toContain(
				reason === "out-of-stock" ? messages.cart.quantityUnavailable : messages.cart.quantityLimit,
			);
			expect(html).not.toContain(messages.cart.updateFailed);
			expect(html).not.toContain("Znížte množstvo");
			expect(html).toContain(messages.cart.quantityUnchanged);
			expect(refused()).not.toContain(messages.cart.quantityUnchanged);
			expect(refused(2)).not.toContain(messages.cart.quantityUnchanged);
		},
	);

	it("keeps the full model and variant, localized URL, stock limits and the pre-code amount together", () => {
		const line = {
			id: "line",
			quantity: 1,
			metadata: [],
			totalPrice: { gross: money(90) },
			unitPrice: { net: money(75) },
			variant: {
				id: "variant",
				name: "V12345",
				trackInventory: true,
				quantityAvailable: 1,
				product: {
					id: "id",
					name: "Base product",
					slug: "base",
					translation: { name: "Thule Epos 2 – nosič na 2 bicykle", slug: "nosic-epos-2" },
				},
				selectionAttributes: [{ attribute: { name: "Farba", slug: "color" }, values: [{ name: "Čierna" }] }],
				nonSelectionAttributes: [],
			},
		};
		const html = render(
			createElement(
				CartProduct as WithChildren<typeof CartProduct>,
				{
					line,
					display: checkoutLineDisplay(line),
					channel: "sk-eur",
					checkoutId: "checkout",
					locale: "sk-SK",
					currency: "EUR",
					shownTotal: 100,
				},
				null,
			),
		);
		expect(html).toContain('href="/sk/nosic-epos-2?variant=variant"');
		expect(html).toContain(">Thule Epos 2<");
		expect(html).toContain(">nosič na 2 bicykle<");
		expect(html).toContain("Farba Čierna");
		expect(html).not.toContain("V12345");
		expect(html.match(/<button[^>]* disabled=/g)).toHaveLength(2);
		expect(html).toContain("100,00");
		expect(html).not.toContain("90,00");
	});

	it("does not advertise an empty cart when the cart failed to load", () => {
		const html = render(
			createElement(CartNotice, {
				failed: true,
				retry: messages.common.retry,
				message: messages.cart.loadFailed,
				channel: "sk-eur",
			}),
		);
		expect(html).toContain(messages.cart.loadFailed);
		expect(html).toContain(messages.common.retry);
		expect(html).not.toContain(messages.cart.emptyCart);
		expect(html).not.toContain(messages.cart.startShopping);
	});

	it.each(["pending", "chosen", "notRequired"] as const)(
		"keeps one live total beside one checkout action for %s shipping",
		(shippingState) => {
			const html = render(
				createElement(CartTotals, {
					surface: "cart",
					locale: "sk-SK",
					summary: {
						subtotal: 120,
						discount: 10,
						voucherCode: "ZIMA",
						giftCard: 45,
						appliedDiscount: 0,
						lineTotals: [120],
						shippingState,
					},
					subtotal: money(110),
					total: money(65),
					shipping: money(0),
					checkoutAction: createElement(CheckoutLink, { checkoutId: "token+/=" }),
				}),
			);
			expect(html.match(/aria-live="polite"/g)).toHaveLength(1);
			expect(html.match(/65,00/g)).toHaveLength(1);
			expect(html.match(/href="\/checkout\?checkout=token%2B%2F%3D"/g)).toHaveLength(1);
			const bar = html.split('data-testid="cart-checkout"')[1];
			expect(bar).toContain(
				shippingState === "pending" ? messages.cart.totalWithoutShipping : messages.cart.total,
			);
			expect(bar.includes(messages.cart.totalWithoutShipping)).toBe(shippingState === "pending");
			expect(bar).toContain("65,00");
			expect(bar).toContain(messages.cart.checkout);
			expect(bar).not.toContain("ZIMA");
		},
	);

	it("removes both checkout URLs while a line or promo change is pending", () => {
		const progress = vi.spyOn(cartContext, "useCartChange").mockReturnValue([true, () => undefined]);
		try {
			for (const closeCart of [undefined, () => undefined]) {
				const html = render(createElement(CheckoutLink, { checkoutId: "token", closeCart }));
				expect(html).not.toContain("href=");
				expect(html).toContain('aria-disabled="true"');
				expect(html).toContain('aria-busy="true"');
				expect(html).toContain(messages.cart.checkout);
			}
		} finally {
			progress.mockRestore();
		}
	});

	it("hands both checkout actions to the same checkout without losing the ID", () => {
		for (const closeCart of [undefined, () => undefined]) {
			const html = render(createElement(CheckoutLink, { checkoutId: "token+/=", closeCart }));
			expect(html).toContain('href="/checkout?checkout=token%2B%2F%3D"');
			expect(html).toContain(messages.cart.checkout);
		}
	});
});
