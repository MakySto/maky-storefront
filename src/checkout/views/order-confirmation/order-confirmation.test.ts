import { type ComponentProps, type ComponentType, type ElementType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import type { ServerOrder } from "@/checkout/lib/checkout-types";
import { OrderDataProvider } from "@/checkout/providers/order-data";
import messages from "@/i18n/messages/sk-SK.json";
import { OrderConfirmation } from "./order-confirmation";

const address = {
	id: "delivery",
	firstName: "Eva",
	lastName: "Malá",
	streetAddress1: "Testovacia 4",
	streetAddress2: "",
	companyName: "",
	city: "Žilina",
	cityArea: "",
	countryArea: "",
	country: { code: "SK", country: "Slovakia" },
	postalCode: "010 01",
};
const total = { amount: 125.5, currency: "EUR" };
const zero = { amount: 0, currency: "EUR" };
const order: ServerOrder = {
	id: "private-order-credential",
	channel: { slug: "sk-eur" },
	languageCodeEnum: "SK",
	number: "12023",
	userEmail: "eva@example.com",
	isPaid: false,
	authorizeStatus: "NONE",
	chargeStatus: "NONE",
	discounts: [],
	lines: [],
	shippingAddress: address,
	billingAddress: { ...address, id: "billing" },
	total: { gross: total, tax: zero },
	totalBalance: total,
	totalCaptured: zero,
	subtotal: { gross: total },
	shippingPrice: { gross: zero, net: zero },
};
const cod = { name: "Kuriér", metadata: [{ key: "maky_cod_for", value: "courier" }] };

// createElement supplies children as its third argument.
type Provider<T extends ElementType> = ComponentType<Omit<ComponentProps<T>, "children">>;

function render(overrides: Partial<ServerOrder> = {}) {
	return renderToStaticMarkup(
		createElement(
			NextIntlClientProvider as Provider<typeof NextIntlClientProvider>,
			{ locale: "sk-SK", timeZone: "UTC", messages },
			createElement(
				OrderDataProvider as Provider<typeof OrderDataProvider>,
				{ orderId: order.id, initialOrder: { ...order, ...overrides } },
				createElement(OrderConfirmation),
			),
		),
	);
}

describe("the order receipt", () => {
	it("confirms receipt separately from payment and shows each contact only once", () => {
		const html = render({ authorizeStatus: "FULL" });
		expect(html).toContain("Objednávka č. 12023");
		expect(html).not.toContain(order.id);
		expect(html).not.toContain(messages.account.order.paid);
		expect(html).not.toContain("confirmation-cod");
		expect(html.match(/eva@example.com/g)).toHaveLength(1);
		expect(html.match(/010 01 Žilina/g)).toHaveLength(1);
		expect(html).toContain(messages.checkout.payment.sameAsShipping);
	});

	it("keeps a different billing company visible even at the same address", () => {
		const html = render({ billingAddress: { ...address, companyName: "Firma" } });
		expect(html).toContain("Firma");
		expect(html).not.toContain(messages.checkout.payment.sameAsShipping);
	});

	it("shows the amount due at handover only for an outstanding COD order", () => {
		const html = render({ deliveryMethod: cod });
		expect(html).toContain("confirmation-cod");
		expect(html).toContain(`${messages.cart.shipping} + ${messages.checkout.summary.codFee}`);
		expect(html).not.toContain('data-testid="summary-cod-fee"');
		expect(html).toMatch(/sumu 125,50\s*€ zaplatíte/);
		expect(html).not.toContain(messages.account.order.paid);
		const paid = render({ deliveryMethod: cod, isPaid: true, chargeStatus: "FULL" });
		expect(paid).toContain(messages.account.order.paid);
		expect(paid).not.toContain("confirmation-cod");
	});

	it("returns shoppers to the order's own market and handles missing email and addresses", () => {
		const html = render({
			channel: { slug: "fr-eur" },
			userEmail: null,
			shippingAddress: null,
			billingAddress: null,
		});
		expect(html).toContain('href="/fr"');
		expect(html).toContain('href="/fr/contact"');
		expect(html).toContain(messages.checkout.confirmation.emailNoticeGeneric);
		expect(html).not.toContain(messages.checkout.confirmation.shippingAddressLabel);
		expect(html).not.toContain(messages.checkout.confirmation.billingAddressLabel);
	});
});
