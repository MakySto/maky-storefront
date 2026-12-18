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
	paymentStatus: "NOT_CHARGED",
	authorizeStatus: "NONE",
	chargeStatus: "NONE",
	discounts: [],
	lines: [],
	shippingAddress: address,
	billingAddress: { ...address, id: "billing" },
	total: { gross: total, tax: zero },
	totalBalance: { ...total, amount: -total.amount },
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
		// Authorized is not paid, and it is not "waiting for the payment" either: the card is charged at fulfilment.
		expect(html).not.toContain(messages.account.order.paid);
		expect(html).toContain(messages.checkout.confirmation.paymentAuthorized);
		expect(html).not.toContain(messages.checkout.confirmation.paymentPending);
		expect(html).not.toContain(messages.checkout.confirmation.paymentFailed);
		expect(html).toContain('data-testid="confirmation-authorized"');
		expect(html.match(/href="\/sk\/kontakt"/g)).toHaveLength(1);
		expect(html).not.toContain("confirmation-cod");
		expect(html.match(/eva@example.com/g)).toHaveLength(1);
		expect(html.match(/010 01 Žilina/g)).toHaveLength(1);
		expect(html).toContain(messages.checkout.payment.sameAsShipping);
	});

	it.each([
		["a refusal next to the authorization", { paymentStatus: "REFUSED" }],
		["a payment still pending", { paymentStatus: "PENDING" }],
		["a partial charge", { chargeStatus: "PARTIAL", paymentStatus: "PARTIALLY_CHARGED" }],
		["a delivery paid on handover", { deliveryMethod: cod }],
	] as const)("does not call an order authorized with %s", (_name, state) => {
		const html = render({ authorizeStatus: "FULL", ...state });
		expect(html).not.toContain(messages.checkout.confirmation.paymentAuthorized);
		expect(html).not.toContain(messages.account.order.paid);
	});

	it("does not call a partly authorized order authorized", () => {
		const html = render({ authorizeStatus: "PARTIAL" });
		expect(html).not.toContain(messages.checkout.confirmation.paymentAuthorized);
		expect(html).toContain(messages.checkout.confirmation.paymentPending);
	});

	it("shows the paid badge for a confirmed charge", () => {
		const html = render({
			isPaid: true,
			paymentStatus: "FULLY_CHARGED",
			chargeStatus: "FULL",
			totalBalance: zero,
			totalCaptured: total,
		});
		expect(html).toContain(messages.account.order.paid);
		expect(html).not.toContain(messages.checkout.confirmation.paymentPending);
	});

	it.each(["PENDING", "NOT_CHARGED"] as const)(
		"avoids asking for another payment with %s",
		(paymentStatus) => {
			const html = render({ paymentStatus });
			expect(html).toContain(messages.checkout.confirmation.paymentPending);
			expect(html).not.toContain(messages.account.order.paid);
			expect(html).not.toContain(messages.checkout.confirmation.paymentFailed);
		},
	);

	it.each(["REFUSED", "CANCELLED"] as const)(
		"explains %s without losing the order or offering to repay",
		(paymentStatus) => {
			const html = render({ paymentStatus });
			expect(html).toContain(messages.checkout.confirmation.confirmedTitle);
			expect(html).toContain(messages.checkout.confirmation.paymentFailed);
			expect(html).not.toContain(messages.account.order.paid);
			expect(html).not.toContain(messages.checkout.confirmation.paymentPending);
			expect(html.match(/href="\/sk\/kontakt"/g)).toHaveLength(1);
		},
	);

	it("leaves a conflicting authorization and refusal unresolved", () => {
		const html = render({ authorizeStatus: "FULL", paymentStatus: "REFUSED" });
		expect(html).toContain(messages.checkout.confirmation.paymentPending);
		expect(html).not.toContain(messages.checkout.confirmation.paymentFailed);
	});

	it("distinguishes partial online payments from the amount due at handover", () => {
		const partial = {
			chargeStatus: "PARTIAL",
			paymentStatus: "PARTIALLY_CHARGED",
			totalCaptured: { ...total, amount: 25 },
			totalBalance: { ...total, amount: -100.5 },
		} as const;
		const online = render(partial);
		expect(online).toContain(messages.checkout.confirmation.paymentPartial);
		expect(online).not.toContain(messages.account.order.paid);
		const delivery = render({ ...partial, deliveryMethod: cod });
		expect(delivery).toMatch(/sumu 100,50\s*€ zaplatíte/);
		expect(delivery).not.toMatch(/sumu 125,50\s*€ zaplatíte/);
		expect(delivery).not.toContain(messages.checkout.confirmation.paymentPartial);
	});

	it.each([zero, total, { ...total, amount: -126 }, { amount: -14, currency: "CZK" }])(
		"omits unverified COD balance %o",
		(totalBalance) => {
			const html = render({ deliveryMethod: cod, totalBalance });
			expect(html).not.toContain("confirmation-cod");
			expect(html).toContain(messages.checkout.confirmation.paymentPending);
		},
	);

	it("does not instruct a COD customer to pay a second time while a charge could still settle", () => {
		for (const state of [
			{ paymentStatus: "PENDING" },
			{ authorizeStatus: "FULL" },
			{ authorizeStatus: "PARTIAL" },
		] as const) {
			const html = render({ ...state, deliveryMethod: cod });
			expect(html).not.toContain("confirmation-cod");
			expect(html).toContain(messages.checkout.confirmation.paymentPending);
		}
	});

	it("says nothing is due on a zero order without claiming a payment", () => {
		const html = render({
			total: { gross: zero, tax: zero },
			totalBalance: zero,
			deliveryMethod: cod,
			isPaid: true,
		});
		expect(html).toContain(messages.checkout.confirmation.nothingDue);
		expect(html).not.toContain("confirmation-cod");
		expect(html).not.toContain(messages.account.order.paid);
		expect(html).not.toContain(messages.checkout.confirmation.paymentPending);
	});

	it.each([
		["FULLY_REFUNDED", messages.account.order.refunded],
		["PARTIALLY_REFUNDED", messages.account.order.partiallyRefunded],
	] as const)("recognizes a later %s on a receipt opened again", (paymentStatus, label) => {
		const html = render({ paymentStatus, isPaid: true, chargeStatus: "FULL", deliveryMethod: cod });
		expect(html).toContain(label);
		expect(html).not.toContain(messages.account.order.paid);
		expect(html).not.toContain("confirmation-cod");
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
		const paid = render({
			deliveryMethod: cod,
			isPaid: true,
			chargeStatus: "FULL",
			paymentStatus: "FULLY_CHARGED",
			totalBalance: zero,
			totalCaptured: total,
		});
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
