import { type ComponentProps, type ComponentType, type ReactNode, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import type { CheckoutFragment } from "@/checkout/graphql";
import messages from "@/i18n/messages/sk-SK.json";
import { AddressFields } from "./address-form-fields";
import { CheckoutHeader } from "./checkout-header";
import { getCheckoutSteps, heldStep } from "./flow";
import { MobileStickyAction } from "./mobile-sticky-action";
import { B2bCompanyFields } from "@/checkout/components/b2b/b2b-company-fields";
import { PaymentError } from "@/checkout/components/payment/payment-error";
import { OrderSummary } from "./order-summary";

// createElement supplies children as the third argument.
type IntlProps = Omit<ComponentProps<typeof NextIntlClientProvider>, "children">;
const render = (content: ReactNode) =>
	renderToStaticMarkup(
		createElement(
			NextIntlClientProvider as ComponentType<IntlProps>,
			{ locale: "sk-SK", timeZone: "UTC", messages },
			content,
		),
	);

const { information, shipping, payment } = messages.checkout.steps;

describe("outcome on the payment step", () => {
	it.each([
		["order", messages.checkout.payment.orderFailed],
		["billing", messages.checkout.payment.billingSaveFailed],
		["payment", messages.checkout.payment.failed],
	] as const)("announces a %s error with a matching title", (kind, title) => {
		const html = render(createElement(PaymentError, { kind, message: title }));
		expect(html).toContain('role="alert"');
		expect(html.split(title)).toHaveLength(2);
		if (kind !== "payment") expect(html).not.toContain(messages.checkout.payment.failed);
	});
});

describe("delivery details", () => {
	const fields = (overrides: Partial<ComponentProps<typeof AddressFields>>) =>
		render(
			createElement(AddressFields, {
				orderedFields: ["companyName", "streetAddress1", "streetAddress2"],
				getFieldLabel: (field) => field,
				isRequiredField: (field) => field === "streetAddress1",
				compactDelivery: true,
				rulesKnown: true,
				formData: {},
				errors: {},
				onFieldChange: () => undefined,
				...overrides,
			}),
		);

	it("offers the two empty optional fields on demand and keeps the street visible", () => {
		const html = fields({});
		expect(html.match(/<button /g)).toHaveLength(2);
		expect(html).toContain('id="streetAddress1"');
		expect(html).not.toContain('id="companyName"');
		expect(html).not.toContain('id="streetAddress2"');
	});

	it("distinguishes the delivery company from business billing on both the button and field", () => {
		const delivery = messages.checkout.addressForm.deliveryCompany;
		expect(fields({})).toContain(delivery);
		expect(fields({ formData: { companyName: "MAKY" } })).toContain(delivery);
		expect(fields({ compactDelivery: false })).not.toContain(delivery);
	});

	it("keeps different delivery and invoice company names apart in autofill and ties each error to its field", () => {
		const delivery = fields({
			autoCompleteScope: "shipping",
			formData: { companyName: "Príjemca" },
		});
		const invoice = render(
			createElement(B2bCompanyFields, {
				value: {
					isBusiness: true,
					companyName: "Kupujúci",
					registrationId: "",
					taxId: "",
					vatId: "",
					billingSameAsShipping: false,
					billingCountry: "SK",
					billingForm: {},
				},
				onChange: () => undefined,
				shippingCountry: "SK",
				canUseShippingAddress: true,
				euMarket: true,
				availableCountries: ["SK"],
				errors: { companyName: "A", registrationId: "B", taxId: "C", vatId: "D" },
			}),
		);
		expect(delivery).toMatch(/autocomplete="shipping organization"/i);
		expect(delivery).toContain('value="Príjemca"');
		expect(invoice.match(/autocomplete="billing organization"/gi)).toHaveLength(1);
		expect(invoice).toMatch(/autocomplete="billing address-line1"/i);
		expect(invoice).toContain('value="Kupujúci"');
		expect(invoice).not.toContain('value="Príjemca"');
		for (const name of ["company-name", "registration-id", "tax-id", "vat-id"]) {
			expect(invoice).toContain(`aria-describedby="b2b-${name}-error"`);
			expect(invoice).toContain(`id="b2b-${name}-error"`);
		}
	});

	it("keeps required, saved and invalid fields visible, including while country rules load", () => {
		for (const html of [
			fields({ rulesKnown: false }),
			fields({ isRequiredField: () => true }),
			fields({ formData: { companyName: "Firma" }, errors: { streetAddress2: "Neplatná hodnota" } }),
			fields({ compactDelivery: false }),
		]) {
			expect(html).toContain('id="companyName"');
			expect(html).toContain('id="streetAddress2"');
		}
	});
});

describe("checkout progress", () => {
	it.each([
		{ isShippingRequired: true, steps: [information, shipping, payment] },
		{ isShippingRequired: false, steps: [information, payment] },
	])(
		"only offers previous steps when isShippingRequired=$isShippingRequired",
		({ isShippingRequired, steps }) => {
			for (const [index, label] of steps.entries()) {
				const html = render(
					createElement(CheckoutHeader, {
						isShippingRequired,
						step: index + 1,
						onStepClick: () => undefined,
					}),
				);
				const items = html.match(/<li\b[^>]*>.*?<\/li>/g) ?? [];
				expect(items).toHaveLength(steps.length);
				expect(items.filter((item) => item.includes('aria-current="step"'))).toHaveLength(1);
				expect(items[index]).toContain('aria-current="step"');
				expect(items[index]).toContain(label);
				for (const [position, item] of items.entries()) {
					expect(item).toContain(steps[position]);
					expect(item.includes("<button")).toBe(position < index);
				}
			}

			const confirmed = render(createElement(CheckoutHeader, { isShippingRequired, step: steps.length + 1 }));
			for (const label of steps) expect(confirmed).toContain(label);
			expect(confirmed).not.toContain("<button");
			expect(confirmed).not.toContain('aria-current="step"');
		},
	);

	it("keeps navigation out of the payment transition", () => {
		expect(render(createElement(CheckoutHeader, {}))).not.toContain("<nav");
	});
});

const money = (amount: number) => ({ amount, currency: "EUR" });
const checkout: CheckoutFragment = {
	id: "checkout",
	channel: { id: "channel", slug: "sk-eur" },
	languageCode: "SK",
	isShippingRequired: true,
	authorizeStatus: "NONE",
	chargeStatus: "NONE",
	giftCards: [],
	availablePaymentGateways: [],
	shippingMethods: [{ id: "delivery", name: "Kuriér", metadata: [], price: money(0) }],
	shippingPrice: { gross: money(0) },
	subtotalPrice: { gross: money(123) },
	totalPrice: { gross: money(123), tax: money(23) },
	lines: [
		{
			id: "line",
			quantity: 1,
			metadata: [],
			totalPrice: { gross: money(123) },
			unitPrice: { gross: money(123), net: money(100) },
			undiscountedUnitPrice: money(123),
			variant: { id: "variant", name: "", attributes: [], product: { name: "Thule" } },
		},
	],
};

function summary(overrides: Partial<CheckoutFragment> = {}) {
	return render(createElement(OrderSummary, { checkout: { ...checkout, ...overrides } }));
}

describe("checkout summary", () => {
	it("distinguishes an undecided delivery from a selected zero-price one even in the collapsed total", () => {
		const undecided = summary();
		const [toggle, details] = undecided.split("</button>");
		expect(toggle).toContain('aria-expanded="false"');
		expect(toggle).toContain(messages.cart.totalWithoutShipping);
		expect(details).toContain('href="/sk/kosik"');
		expect(details).toContain(`>${messages.cart.shipping}</dt><dd>—</dd>`);
		expect(details).toContain(messages.cart.totalWithoutShipping);
		expect(undecided).not.toContain(messages.checkout.summary.total);

		const chosen = summary({ deliveryMethod: { id: "delivery" } });
		expect(chosen).toContain(`>${messages.cart.shipping}</dt><dd>0,00`);
		expect(chosen).not.toContain(messages.cart.totalWithoutShipping);
		expect(chosen).toContain(messages.checkout.summary.total);
		expect(chosen).toContain("123,00");
	});

	it("leaves shipping out of a digital purchase", () => {
		const digital = summary({ isShippingRequired: false, shippingMethods: [] });
		expect(digital).not.toContain(messages.cart.shipping);
		expect(digital).not.toContain(messages.cart.totalWithoutShipping);
		expect(digital).toContain(messages.checkout.summary.total);
		expect(digital).toContain("123,00");
	});
});

describe("mobile order action", () => {
	it.each([false, true])("keeps the final label and amount while loading=%s", (isLoading) => {
		const label = messages.checkout.placeOrder;
		const html = render(createElement(MobileStickyAction, { label, total: "123,00 €", isLoading }));
		expect(html).toContain('type="submit"');
		expect(html).toContain(label);
		expect(html).toContain("123,00 €");
		expect(html.includes(" disabled=")).toBe(isLoading);
	});
});

describe("a payment in progress", () => {
	it("offers no step, no logo link and no way back to the cart", () => {
		const header = (locked: boolean) =>
			render(
				createElement(CheckoutHeader, { step: 3, onStepClick: () => undefined, homeHref: "/de", locked }),
			);
		const open = header(false);
		expect(open).toContain('href="/de"');
		expect(open.match(/<button/g)).toHaveLength(2);

		const locked = header(true);
		expect(locked).not.toContain("<button");
		expect(locked).not.toContain("<a ");
		for (const label of [information, shipping, payment]) expect(locked).toContain(label);

		const summaryOf = (isLocked: boolean) =>
			render(createElement(OrderSummary, { checkout, locked: isLocked }));
		expect(summaryOf(false)).toContain('href="/sk/kosik"');
		const lockedSummary = summaryOf(true);
		expect(lockedSummary).not.toContain("<a ");
		expect(lockedSummary).toContain(messages.cart.viewCart);
		expect(lockedSummary).toContain('aria-disabled="true"');
	});

	it("keeps the payment step on screen whatever step the address names", () => {
		for (const isShippingRequired of [true, false]) {
			const steps = getCheckoutSteps(isShippingRequired);
			const paymentStep = steps.find((step) => step.id === "PAYMENT");
			for (const named of steps) {
				expect(heldStep(named, false, steps)).toBe(named);
				expect(heldStep(named, true, steps)).toBe(paymentStep);
			}
		}
	});

	it("leads the logo to the market's home, not to the default market", () => {
		expect(render(createElement(CheckoutHeader, { homeHref: "/de" }))).toContain('href="/de"');
		expect(render(createElement(CheckoutHeader, {}))).toContain('href="/"');
	});
});

describe("room for the fixed order button", () => {
	it("is taken by the button itself, so a step without one has no empty band", () => {
		const html = render(
			createElement(MobileStickyAction, { label: messages.checkout.placeOrder, isLoading: false }),
		);
		expect(html).toContain("data-mobile-sticky-spacer");
		expect(html.indexOf("data-mobile-sticky-spacer")).toBeLessThan(html.indexOf('type="submit"'));
	});
});
