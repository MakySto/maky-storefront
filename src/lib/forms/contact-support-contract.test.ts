import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { submitContactAction } from "@/app/[channel]/(main)/kontakt/actions";
import { sendReply } from "@/app/(support)/[channel]/kontakt/odpoved/actions";
import { MAX_REPLY } from "@/app/(support)/[channel]/kontakt/odpoved/validation";
import { CONTACT_MARKET_LOCALES } from "./contact-contract";
import accepted from "./__fixtures__/forms-backend-v1/fixtures/contact-create-pending.response.json";
import account from "./__fixtures__/forms-backend-v1/fixtures/contact-account.request.json";
import product from "../../../docs/contracts/contact-support-v1/product.schema.json";
import reply from "../../../docs/contracts/contact-support-v1/follow-up.schema.json";

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "203.0.113.8" }) }));
vi.mock("@/lib/auth/has-auth-session", () => ({ hasAuthSession: async () => false }));

const base = "https://cms.example.invalid";
const post = vi.fn<typeof fetch>();
const submissionId = accepted.submission.submissionId;

beforeEach(() => {
	post.mockReset();
	vi.stubGlobal("fetch", post);
	vi.stubEnv("MAKY_CONTACT_FORM_MARKETS", "sk");
	vi.stubEnv("PAYLOAD_CMS_URL", base);
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_ID", "fixture");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_SECRET", "fixture");
	vi.stubEnv("MAKY_FORMS_HMAC_SECRET", "test-contact-support".repeat(2));
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

describe("contact support v1 wire contract", () => {
	it("pins the same two extension schemas as Payload without modifying the v1 fixtures", () => {
		expect(
			createHash("sha256")
				.update(JSON.stringify([product, reply]))
				.digest("hex"),
		).toBe("c77c4d82a6b0a8893688bc75fb9b82b7a0511cc62c4cca457655a70d316f0d77");
		expect(reply.properties.market.enum).toEqual(Object.keys(CONTACT_MARKET_LOCALES));
		expect(reply.properties.message.maxLength).toBe(MAX_REPLY);
	});

	it("sends public product context through the actual storefront action and reads the provider acknowledgement", async () => {
		post.mockResolvedValue(Response.json(accepted, { status: 201 }));
		const data = new FormData();
		const sample = product.examples[0]!;
		for (const [key, value] of Object.entries({
			submissionId,
			channel: "sk-eur",
			name: "Test",
			email: "test@example.com",
			topic: product["x-topicIfPresent"],
			product: sample.slug,
			variant: sample.variant!,
			message: "Test product",
		}))
			data.set(key, value);
		const result = await submitContactAction({ status: "idle" }, data);
		expect(result).toEqual({
			status: "received",
			acknowledgement: { duplicate: false, submissionNumber: accepted.submission.submissionNumber },
		});
		const [url, options] = post.mock.calls[0];
		expect(options?.method + " " + new URL(String(url)).pathname).toBe(product["x-endpoint"]);
		expect(JSON.parse(String(options?.body))).toMatchObject({ product: sample, submissionId, order: null });
	});

	it("keeps the v1 order object shape and excludes guest-supplied Saleor identifiers", async () => {
		post.mockResolvedValue(Response.json(accepted, { status: 201 }));
		const data = new FormData();
		for (const [key, value] of Object.entries({
			submissionId,
			channel: "sk-eur",
			name: account.customer.name,
			email: account.customer.email,
			topic: account.topic,
			order: account.order.orderNumber,
			saleorOrderId: account.order.saleorOrderId,
			message: account.message,
		}))
			data.set(key, value);
		await submitContactAction({ status: "idle" }, data);
		const request = JSON.parse(String(post.mock.calls[0][1]?.body));
		expect(request).toHaveProperty("order", { orderNumber: account.order.orderNumber });
		expect(request).not.toHaveProperty("product");
	});

	it("posts the follow-up example unchanged and returns only its acknowledgement", async () => {
		post.mockResolvedValue(Response.json(reply["x-successBody"], { status: reply["x-successStatus"] }));
		const sample = reply.examples[0];
		expect(await sendReply("sk-eur", sample.token, sample.submissionId, sample.message)).toBe("received");
		const [url, options] = post.mock.calls[0];
		expect(options?.method + " " + new URL(String(url)).pathname).toBe(reply["x-endpoint"]);
		expect(JSON.parse(String(options?.body))).toEqual(sample);
		expect(new Headers(options?.headers).get("X-Maky-Forms-Submission-Id")).toBe(sample.submissionId);
	});
});
