import { type ComponentType, type ReactNode, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "@/i18n/messages/sk-SK.json";
import { checkoutLineDisplay } from "@/lib/checkout-line-display";
import { CartProduct } from "./cart-product";
import { CartTotals } from "./cart-totals";
import { CartNotice } from "./cart-notice";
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

	it("hands both checkout actions to the same checkout without losing the ID", () => {
		for (const closeCart of [undefined, () => undefined]) {
			const html = render(createElement(CheckoutLink, { checkoutId: "token+/=", closeCart }));
			expect(html).toContain('href="/checkout?checkout=token%2B%2F%3D"');
			expect(html).toContain(messages.cart.checkout);
		}
	});
});
