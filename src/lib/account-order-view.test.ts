import { describe, expect, it } from "vitest";
import { accountOrderPayment, orderDeliveryName, orderLineLabels, sameAddress } from "./account-order-view";

const EUR = (amount: number) => ({ amount, currency: "EUR" });
const COD = { translation: null, metadata: [{ key: "maky_cod_for", value: "method-1" }] };
const order = (changes: object = {}) => ({
	status: "UNFULFILLED",
	origin: "CHECKOUT",
	paymentStatus: "NOT_CHARGED",
	isPaid: false,
	chargeStatus: "NONE",
	authorizeStatus: "NONE",
	total: { gross: EUR(94.89) },
	totalBalance: EUR(-94.89),
	deliveryMethod: { translation: null, metadata: [] },
	...changes,
});
const paid = { isPaid: true, chargeStatus: "FULL", paymentStatus: "FULLY_CHARGED", totalBalance: EUR(0) };

describe("what the order in the account says about its payment", () => {
	it("an unpaid cash-on-delivery order names the amount for the courier", () => {
		expect(accountOrderPayment(order({ deliveryMethod: COD }))).toEqual({ kind: "cod", due: EUR(94.89) });
	});

	it("a paid order says how it was paid, when the order knows", () => {
		expect(accountOrderPayment(order(paid))).toEqual({ kind: "paid", method: "online" });
		expect(accountOrderPayment(order({ ...paid, deliveryMethod: COD }))).toEqual({
			kind: "paid",
			method: "cod",
		});
		expect(accountOrderPayment(order({ ...paid, origin: "DRAFT" }))).toEqual({ kind: "paid", method: null });
	});

	it("only an order from the checkout has a payment on its way", () => {
		expect(accountOrderPayment(order())).toEqual({ kind: "pending" });
		expect(accountOrderPayment(order({ origin: "DRAFT" }))).toEqual({ kind: "notPaid" });
		// The delivery method was deleted in Saleor: it may have been cash on delivery.
		expect(accountOrderPayment(order({ deliveryMethod: null }))).toEqual({ kind: "notPaid" });
	});

	it.each(["CANCELED", "EXPIRED", "RETURNED"])("a closed order (%s) asks for nothing", (status) => {
		expect(accountOrderPayment(order({ status }))).toBeNull();
		expect(accountOrderPayment(order({ status, deliveryMethod: COD }))).toBeNull();
		expect(accountOrderPayment(order({ status, paymentStatus: "FULLY_REFUNDED" }))).toEqual({
			kind: "refunded",
		});
	});
});

describe("the delivery of the order", () => {
	it("is named in the market's language, else as it was bought", () => {
		const shippingMethodName = "Doručenie na adresu";
		const deliveryMethod = { translation: { name: "Lieferung" }, metadata: [] };
		expect(orderDeliveryName({ shippingMethodName, deliveryMethod })).toBe("Lieferung");
		expect(orderDeliveryName({ shippingMethodName, deliveryMethod: null })).toBe(shippingMethodName);
		expect(orderDeliveryName({ shippingMethodName: null, deliveryMethod: null })).toBeNull();
	});
});

describe("what a bought line is called", () => {
	const chains = "Snehové reťaze SnowDrive S-16, veľkosť 22,5 – N16105";

	it("says a code that is already in the name only there", () => {
		expect(orderLineLabels({ productName: chains, variantName: "N16105", productSku: "N16105" })).toEqual({
			productName: chains,
			variant: null,
			code: null,
		});
	});

	it("says the code when the name does not, and does not take a longer code for it", () => {
		const line = { variantName: "N1610", productSku: "N1610" };
		expect(orderLineLabels({ ...line, productName: "Snehové reťaze" }).code).toBe("N1610");
		expect(orderLineLabels({ ...line, productName: chains }).code).toBe("N1610");
	});

	it("never prints the internal part of a set's SKU", () => {
		const productSku = "N21048|N20003|N15428|CFMP-B-NOR-57acce2f8ef56b-000000";
		const name = { productName: "Strešný nosič", productSku };
		expect(orderLineLabels({ ...name, variantName: "N21048|N20003|N15428" })).toEqual({
			productName: "Strešný nosič",
			variant: null,
			code: "N21048|N20003|N15428",
		});
		expect(JSON.stringify(orderLineLabels({ ...name, variantName: productSku }))).not.toContain("CFMP");
		expect(JSON.stringify(orderLineLabels({ ...name, variantName: `${productSku} x` }))).not.toContain(
			"CFMP",
		);
	});

	it("keeps a variant that is a word for people", () => {
		expect(
			orderLineLabels({ productName: "Strešný nosič", variantName: "120 cm", productSku: "T1" }),
		).toEqual({ productName: "Strešný nosič", variant: "120 cm", code: null });
	});
});

describe("one address or two", () => {
	const address = {
		firstName: "Jana",
		lastName: "Nováková",
		companyName: "",
		streetAddress1: "Hlavná 1",
		streetAddress2: "",
		city: "Žilina",
		postalCode: "010 01",
		countryArea: "",
		country: { code: "SK" },
	};

	it("prints one when both read the same", () => {
		expect(sameAddress(address, { ...address, city: "ŽILINA", postalCode: "01001" })).toBe(true);
	});

	it("prints two when a company or a street differs, or one is missing", () => {
		expect(sameAddress(address, { ...address, companyName: "Firma s. r. o." })).toBe(false);
		expect(sameAddress(address, { ...address, streetAddress1: "Hlavná 2" })).toBe(false);
		expect(sameAddress(address, null)).toBe(false);
	});
});
