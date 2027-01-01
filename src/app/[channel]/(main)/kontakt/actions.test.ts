import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What the contact action does NOT trust the browser for.
 *
 * The form posts fields; it does not get to say which market's mailbox they land in,
 * and it does not get to see anything the provider returned beyond a reference number.
 */

vi.mock("server-only", () => ({}));

const submitContactToPayload = vi.fn();
vi.mock("@/lib/forms/payload-forms-client", () => ({
	submitContactToPayload: (...args: unknown[]) => submitContactToPayload(...args),
}));
const hasAuthSession = vi.fn();
const executeAuthenticatedGraphQL = vi.fn();
vi.mock("@/lib/auth/has-auth-session", () => ({ hasAuthSession }));
vi.mock("@/lib/graphql", () => ({ executeAuthenticatedGraphQL }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "203.0.113.7" }) }));

const accepted = (overrides: Record<string, unknown> = {}) => ({
	status: "ok",
	value: {
		id: "018f1000-0000-7000-8000-000000000002",
		submissionId: "018f0000-0000-7000-8000-000000000002",
		submissionNumber: "KON-2026-000001",
		submittedAt: "2026-09-11T12:00:00.000Z",
		emailDelivery: {
			customerStatus: "pending",
			customerSentAt: null,
			customerAttemptCount: 0,
			customerLastAttemptAt: null,
			internalStatus: "pending",
			internalSentAt: null,
			internalAttemptCount: 0,
			internalLastAttemptAt: null,
		},
		duplicate: false,
		...overrides,
	},
});

const form = (overrides: Record<string, string> = {}) => {
	const data = new FormData();
	const fields: Record<string, string> = {
		channel: "sk-eur",
		submissionId: "018f0000-0000-7000-8000-000000000002",
		name: "Meno Priezvisko",
		email: "customer@example.com",
		phone: "",
		topic: "productAdvice",
		order: "",
		message: "Text správy.",
		...overrides,
	};
	for (const [key, value] of Object.entries(fields)) data.set(key, value);
	return data;
};

async function submit(data: FormData) {
	const { submitContactAction } = await import("./actions");
	return submitContactAction({ status: "idle" }, data);
}

beforeEach(() => {
	vi.resetModules();
	vi.stubEnv("MAKY_CONTACT_FORM_MARKETS", "sk,at");
	hasAuthSession.mockReset().mockResolvedValue(false);
	executeAuthenticatedGraphQL.mockReset();
	submitContactToPayload.mockReset();
	submitContactToPayload.mockResolvedValue(accepted());
	vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

describe("the market is derived, never accepted from the form", () => {
	it("uses the channel's own market and locale", async () => {
		await submit(form({ channel: "at-eur" }));
		const sent = submitContactToPayload.mock.calls[0][0];
		expect(sent.market).toBe("AT");
		expect(sent.locale).toBe("de"); // AT and DE share a Payload locale
	});

	it("ignores a market or locale smuggled in through the form", async () => {
		await submit(form({ channel: "sk-eur", market: "DE", locale: "de" } as never));
		const sent = submitContactToPayload.mock.calls[0][0];
		expect(sent.market).toBe("SK");
		expect(sent.locale).toBe("sk");
	});

	it("files nothing at all for an unknown channel", async () => {
		const state = await submit(form({ channel: "zz-zzz" }));
		expect(state.status).toBe("failed");
		expect(submitContactToPayload).not.toHaveBeenCalled();
	});
});

describe("the submission id is the idempotency key", () => {
	it("passes the form's id through unchanged, so a retry replays", async () => {
		await submit(form());
		expect(submitContactToPayload.mock.calls[0][0].submissionId).toBe("018f0000-0000-7000-8000-000000000002");
	});

	it("refuses to file without a well-formed one rather than risk a duplicate", async () => {
		for (const bad of ["", "not-a-uuid", "../../etc/passwd"]) {
			submitContactToPayload.mockClear();
			const state = await submit(form({ submissionId: bad }));
			expect(state.status).toBe("failed");
			expect(submitContactToPayload).not.toHaveBeenCalled();
		}
	});
});

describe("what the browser is told", () => {
	it("gets the reference and the duplicate flag, and nothing else", async () => {
		const state = await submit(form());
		expect(state.status).toBe("received");
		if (state.status !== "received") return;
		expect(Object.keys(state.acknowledgement).sort()).toEqual(["duplicate", "submissionNumber"]);
		// No provider id, no timestamps, no per-channel delivery state.
		expect(JSON.stringify(state)).not.toContain("018f1000");
		expect(JSON.stringify(state)).not.toContain("customerStatus");
	});

	it("reports a replay as a replay", async () => {
		submitContactToPayload.mockResolvedValue(accepted({ duplicate: true }));
		const state = await submit(form());
		expect(state.status === "received" && state.acknowledgement.duplicate).toBe(true);
	});
});

describe("failures are classified, not guessed", () => {
	it.each([
		["SUBMISSION_ID_CONFLICT", 409, "conflict"],
		["BODY_TOO_LARGE", 413, "tooLarge"],
		["INVALID_REQUEST", 400, "unavailable"],
	])("%s becomes %s", async (code, httpStatus, kind) => {
		submitContactToPayload.mockResolvedValue({ status: "rejected", httpStatus, code });
		const state = await submit(form());
		expect(state.status).toBe("failed");
		expect(state.status === "failed" && state.kind).toBe(kind);
	});

	// A timeout says the answer did not arrive. It does not say nothing was stored, so
	// the UI must not tell the customer to start again — the retry reuses the same id.
	it("a timeout is unavailable, not a confirmed non-delivery", async () => {
		submitContactToPayload.mockResolvedValue({ status: "unavailable", reason: "timeout after 8000ms" });
		const state = await submit(form());
		expect(state.status === "failed" && state.kind).toBe("unavailable");
	});

	it("missing settings are distinct from a transient failure", async () => {
		submitContactToPayload.mockResolvedValue({
			status: "notConfigured",
			missing: ["MAKY_FORMS_HMAC_SECRET"],
		});
		const state = await submit(form());
		expect(state.status === "failed" && state.kind).toBe("notConfigured");
		// The missing variable NAMES must not reach the browser.
		expect(JSON.stringify(state)).not.toContain("HMAC");
	});
});

describe("invalid input never reaches the provider", () => {
	it("returns field errors and files nothing", async () => {
		const state = await submit(form({ email: "nope", message: "" }));
		expect(state.status).toBe("invalid");
		expect(submitContactToPayload).not.toHaveBeenCalled();
	});
});

describe("support context", () => {
	it("blocks direct posts to disabled markets even with a valid channel", async () => {
		expect(await submit(form({ channel: "de-eur" }))).toEqual({ status: "failed", kind: "notConfigured" });
		expect(submitContactToPayload).not.toHaveBeenCalled();
		expect(executeAuthenticatedGraphQL).not.toHaveBeenCalled();
	});

	it("sends a structured order hint for guests and ignores supplied IDs", async () => {
		await submit(
			form({
				topic: "orderStatus",
				order: " ORD-23 ",
				saleorCustomerId: "forged",
				saleorOrderId: "forged",
				source: "account",
			}),
		);
		const sent = submitContactToPayload.mock.calls[0][0];
		expect(sent.source).toBe("guest");
		expect(sent.order).toEqual({ orderNumber: "ORD-23" });
		expect(executeAuthenticatedGraphQL).not.toHaveBeenCalled();
	});

	const currentAccount = {
		ok: true,
		data: {
			me: {
				id: "customer-1",
				email: "Customer@example.com",
				orders: { edges: [{ node: { number: "23", id: "order-23" } }] },
			},
		},
	};
	it.each(["ORD-23", "23"])(
		"takes identifiers for %s solely from the current user's own orders",
		async (order) => {
			hasAuthSession.mockResolvedValue(true);
			executeAuthenticatedGraphQL.mockResolvedValue(currentAccount);
			await submit(form({ topic: "returns", order, saleorOrderId: "forged" }));
			expect(executeAuthenticatedGraphQL.mock.calls[0][1].cache).toBe("no-cache");
			expect(submitContactToPayload.mock.calls[0][0]).toMatchObject({
				source: "account",
				order: { orderNumber: order, saleorCustomerId: "customer-1", saleorOrderId: "order-23" },
			});
		},
	);

	it.each([
		["ORD-23", "other@example.com", "guest"],
		["ORD-230", "customer@example.com", "account"],
	])("does not link %s to a mismatched account or order", async (order, email, source) => {
		hasAuthSession.mockResolvedValue(true);
		executeAuthenticatedGraphQL.mockResolvedValue(currentAccount);
		await submit(form({ topic: "complaint", order, email }));
		const sent = submitContactToPayload.mock.calls[0][0];
		expect(sent.source).toBe(source);
		expect(sent.order).toEqual({ orderNumber: order });
	});

	it("does not treat a stale session cookie as account proof", async () => {
		hasAuthSession.mockResolvedValue(true);
		executeAuthenticatedGraphQL.mockResolvedValue({ ok: false });
		await submit(form());
		expect(submitContactToPayload.mock.calls[0][0].source).toBe("guest");
	});

	it("forwards the public product and variant only for product advice", async () => {
		await submit(
			form({
				product: "https://maky.store/sk/thule-box?campaign=summer#details",
				variant: "X42",
				order: "ORD-23",
			}),
		);
		const sent = submitContactToPayload.mock.calls[0][0];
		expect(sent.product).toEqual({ slug: "thule-box", variant: "X42" });
		expect(sent.order).toBeNull();
		await submit(form({ topic: "account", product: "thule-box", variant: "X42" }));
		expect(submitContactToPayload.mock.calls[1][0]).not.toHaveProperty("product");
	});

	it("never passes internal variant identifiers to support", async () => {
		await submit(form({ product: "thule-box", variant: "X42|CFMP-INTERNAL" }));
		expect(submitContactToPayload.mock.calls[0][0].product).toEqual({ slug: "thule-box", variant: null });
	});

	it.each([
		"https://maky.store.example.org/sk/box",
		"https://maky.store/cz/box",
		"https://maky.store/sk/account/orders/3",
		"//evil",
		"x\ny",
	])("refuses an unsafe or mismatched product link %s", async (product) => {
		expect(await submit(form({ product }))).toMatchObject({ status: "invalid", focus: "product" });
		expect(submitContactToPayload).not.toHaveBeenCalled();
	});

	it("keeps the existing retry limits for repeated messages", async () => {
		for (let i = 0; i < 6; i++) await submit(form());
		expect(await submit(form())).toMatchObject({ status: "blocked" });
		expect(submitContactToPayload).toHaveBeenCalledTimes(6);
	});
});
