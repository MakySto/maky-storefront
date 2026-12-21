import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * One checkout must not be paid for twice. The tab that started a card payment can be gone while the checkout still
 * looks unpaid, so the server asks about the attempt the checkout remembers before it starts another payment or an
 * order paid on delivery.
 * MOCKS: the Saleor transport (answers by the document asked) and the translator (it answers with the key).
 */

const { executePublicGraphQL } = vi.hoisted(() => ({ executePublicGraphQL: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL, executeAuthenticatedGraphQL: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("@/checkout/lib/server/resolve-fallback-locale", () => ({
	resolveFallbackLocale: async () => "sk-SK",
}));

const { initializeCheckoutTransactionAction, runCodCheckoutCompleteAction } = await import("./actions");

const ID = "Q2hlY2tvdXQ6MTIzNDU2Nzg=";
const EARLIER = "transaction-earlier";
const gateway = { id: "saleor.app.payment.stripe" };
const card = { id: "courier", name: "Kuriér", price: { amount: 4.9, currency: "EUR" }, metadata: [] };
const cod = {
	id: "courier-cod",
	name: "Kuriér, dobierka",
	price: { amount: 7.9, currency: "EUR" },
	metadata: [{ key: "maky_cod_for", value: card.id }],
};
const checkout = (changes: object = {}) => ({
	id: ID,
	channel: { slug: "sk-eur" },
	authorizeStatus: "NONE",
	chargeStatus: "NONE",
	totalPrice: { gross: { amount: 100, currency: "EUR" } },
	subtotalPrice: { gross: { amount: 95.1, currency: "EUR" } },
	deliveryMethod: { id: card.id },
	shippingMethods: [card, cod],
	availablePaymentGateways: [gateway],
	lines: [],
	cardAttempt: null,
	...changes,
});

type Event = { type: string; message?: string; refunded?: number } | null;
let calls: string[];
let recorded: Array<{ key: string; value: string }>;

/** Saleor holds `before`, answers for the earlier transaction with `event`, and holds `after` from then on. */
function saleor(options: {
	before: ReturnType<typeof checkout>;
	event?: Event;
	after?: ReturnType<typeof checkout> | null;
	metadataErrors?: Array<{ code: string }>;
	clientSecret?: string | null;
}) {
	let asked = false;
	executePublicGraphQL.mockImplementation(async (document: unknown, { variables }: { variables: never }) => {
		const text = String(document);
		const name = /(?:mutation|query)\s+(\w+)/.exec(text)?.[1] ?? "?";
		calls.push(name);
		if (name === "transactionProcess") {
			asked = true;
			if (options.event === undefined) return { ok: false, error: { message: "timeout" } };
			const { id } = variables as { id: string };
			const refunded = options.event?.refunded;
			const amounts = { chargedAmount: { amount: 0 }, refundedAmount: { amount: refunded } };
			const transaction = { id, ...(refunded && amounts) };
			return {
				ok: true,
				data: { transactionProcess: { transaction, transactionEvent: options.event, errors: [] } },
			};
		}
		if (name === "transactionInitialize") {
			const secret = options.clientSecret === undefined ? "pi_new_secret_x" : options.clientSecret;
			const data = secret ? { paymentIntent: { stripeClientSecret: secret } } : null;
			return {
				ok: true,
				data: { transactionInitialize: { transaction: { id: "transaction-new" }, data, errors: [] } },
			};
		}
		if (text.includes("updateMetadata")) {
			recorded.push(...(variables as { input: typeof recorded }).input);
			return { ok: true, data: { updateMetadata: { errors: options.metadataErrors ?? [] } } };
		}
		if (text.includes("checkoutComplete")) {
			return { ok: true, data: { checkoutComplete: { order: { id: "order-1" }, errors: [] } } };
		}
		const after = options.after === undefined ? options.before : options.after;
		return { ok: true, data: { checkout: asked ? after : options.before } };
	});
}

const pay = () =>
	initializeCheckoutTransactionAction({ checkoutId: ID, amount: 100, paymentGateway: gateway }, "sk", {
		currency: "EUR",
		deliveryMethodId: card.id,
	});
const orderOnDelivery = () => runCodCheckoutCompleteAction(ID, 100, "sk");
const started = () => calls.includes("transactionInitialize");
const ordered = () => calls.includes("checkoutComplete");

beforeEach(() => {
	vi.stubEnv("B2B_CHECKOUT_UI_ENABLED", "false");
	vi.stubEnv("ENABLE_STRIPE_PAYMENTS", "true");
	executePublicGraphQL.mockReset();
	calls = [];
	recorded = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("a card payment", () => {
	it("is remembered on the checkout before the browser can confirm it", async () => {
		saleor({ before: checkout() });
		expect(await pay()).toMatchObject({ ok: true, data: { transaction: { id: "transaction-new" } } });
		expect(calls).not.toContain("transactionProcess");
		expect(recorded).toEqual([{ key: "maky.card.attempt.v1", value: "transaction-new" }]);
	});

	it("is not remembered when there is nothing to confirm", async () => {
		saleor({ before: checkout(), clientSecret: null });
		await pay();
		expect(recorded).toEqual([]);
	});

	it("goes on when the checkout refuses the note, and says so in the log", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		saleor({ before: checkout(), metadataErrors: [{ code: "B2B_CHECKOUT_LOCKED" }] });
		expect(await pay()).toMatchObject({ ok: true });
		expect(warn).toHaveBeenCalledWith("[checkout] card attempt not recorded:", "B2B_CHECKOUT_LOCKED");
		warn.mockRestore();
	});
});

const remembered = (changes: object = {}) => checkout({ cardAttempt: EARLIER, ...changes });
const paid = { authorizeStatus: "FULL", chargeStatus: "FULL" };

describe("another card payment while the checkout remembers an earlier one", () => {
	it("does not start when the earlier one went through and Saleor learns of it only now", async () => {
		const after = remembered(paid);
		saleor({ before: remembered(), event: { type: "CHARGE_SUCCESS" }, after });
		expect(await pay()).toEqual({
			ok: false,
			code: "FINAL_STATE_UNCONFIRMED",
			error: "checkout.payment.authorizedBody",
			checkout: after,
		});
		expect(started()).toBe(false);
	});

	it("does not start when the earlier one covers the order only in part", async () => {
		const after = remembered({ authorizeStatus: "PARTIAL", chargeStatus: "PARTIAL" });
		saleor({ before: remembered(), event: { type: "CHARGE_SUCCESS" }, after });
		expect(await pay()).toMatchObject({ ok: false, error: "checkout.payment.partialCoverage" });
		expect(started()).toBe(false);
	});

	it.each<[string, Event | undefined, ReturnType<typeof checkout> | null]>([
		["the payment app gives no answer", undefined, remembered()],
		["the app could not read the payment", { type: "CHARGE_FAILURE", message: "Stripe API" }, remembered()],
		["the app calls it made and the checkout does not show it", { type: "CHARGE_SUCCESS" }, remembered()],
		["the checkout is gone", { type: "CHARGE_SUCCESS" }, null],
	])("asks the customer to verify when %s", async (_, event, after) => {
		saleor({ before: remembered(), event, after });
		expect(await pay()).toEqual({
			ok: false,
			unconfirmed: true,
			error: "checkout.payment.orderUnconfirmed",
		});
		expect(started()).toBe(false);
	});

	it.each<[string, Event]>([
		["it was abandoned", { type: "CHARGE_ACTION_REQUIRED" }],
		["the bank refused it", { type: "CHARGE_FAILURE", message: "Payment intent failed" }],
		["its money was refunded", { type: "CHARGE_SUCCESS", refunded: 100 }],
	])("starts when %s, and is remembered instead of it", async (_, event) => {
		saleor({ before: remembered(), event });
		expect(await pay()).toMatchObject({ ok: true });
		expect(recorded).toEqual([{ key: "maky.card.attempt.v1", value: "transaction-new" }]);
	});
});

describe("cash on delivery while the checkout remembers a card payment", () => {
	const onDelivery = (changes: object = {}) => remembered({ deliveryMethod: { id: cod.id }, ...changes });

	it("is not ordered when the card was charged", async () => {
		const after = onDelivery({ authorizeStatus: "PARTIAL", chargeStatus: "PARTIAL" });
		saleor({ before: onDelivery(), event: { type: "CHARGE_SUCCESS" }, after });
		expect(await orderOnDelivery()).toEqual({
			ok: false,
			code: "FINAL_STATE_UNCONFIRMED",
			error: "checkout.payment.coveredCod",
			checkout: after,
		});
		expect(ordered()).toBe(false);
	});

	it("asks the customer to verify when nobody can say", async () => {
		saleor({ before: onDelivery() });
		expect(await orderOnDelivery()).toMatchObject({ ok: false, unconfirmed: true });
		expect(ordered()).toBe(false);
	});

	it("is ordered when the card was not charged, and when there was no card payment", async () => {
		saleor({ before: onDelivery(), event: { type: "CHARGE_ACTION_REQUIRED" } });
		expect(await orderOnDelivery()).toEqual({ ok: true, orderId: "order-1" });

		calls = [];
		saleor({ before: onDelivery({ cardAttempt: null }) });
		expect(await orderOnDelivery()).toEqual({ ok: true, orderId: "order-1" });
		expect(calls).not.toContain("transactionProcess");
	});
});
