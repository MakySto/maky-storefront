import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { submitContactToPayload } from "@/lib/forms/payload-forms-client";
import { signFormsRequest } from "@/lib/forms/signature";
import { proxy } from "@/proxy";
import { getReplyCopy } from "./copy";
import { sendReply } from "./actions";

const token = "b".repeat(64);
const id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const secret = "private-test-secret-key";
let requestNumber = 0;
const fetchMock = vi.fn<typeof fetch>();
const post = (body: unknown, status = 200) =>
	fetchMock.mockResolvedValueOnce(Response.json(body, { status }));

vi.mock("next/headers", () => ({
	headers: async () => new Headers({ "x-real-ip": "ip-" + requestNumber }),
}));

beforeEach(() => {
	requestNumber++;
	vi.stubEnv("PAYLOAD_CMS_URL", "https://cms.example.test/");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_ID", "access-id");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_SECRET", "access-secret");
	vi.stubEnv("MAKY_FORMS_HMAC_SECRET", secret);
	vi.stubEnv("MAKY_CONTACT_FORM_MARKETS", "sk,ca");
	vi.stubGlobal("fetch", fetchMock);
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	fetchMock.mockReset();
});

describe("customer reply links", () => {
	it("routes friendly URLs to the private page in all twelve markets", async () => {
		vi.stubEnv("NODE_ENV", "production");
		const languages = new Set<string>();
		for (const [market, config] of Object.entries(CHANNEL_MAP)) {
			const res = await proxy(new NextRequest(`https://maky.store/${market}/kontakt/odpoved`));
			expect(res.headers.get("x-middleware-rewrite")).toContain(`/${config.saleorSlug}/kontakt/odpoved`);
			expect(res.headers.get("x-robots-tag")).toContain("noindex");
			expect(res.headers.get("cache-control")).toContain("no-store");
			expect(res.headers.get("referrer-policy")).toBe("no-referrer");
			expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
			languages.add(getReplyCopy(config.saleorSlug).heading);
		}
		expect(languages.size).toBe(10);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("signs exactly the forwarded bytes with CF credentials and a server-derived market", async () => {
		post({ ok: true });
		expect(await sendReply("ca-cad", token, id, "  Nový text.\nĎakujem!  ")).toBe("received");
		const [url, options] = fetchMock.mock.calls[0];
		expect(url).toBe("https://cms.example.test/api/contact-requests/follow-up");
		expect(options).toMatchObject({ method: "POST", cache: "no-store", redirect: "manual" });
		const raw = String(options?.body);
		expect(JSON.parse(raw)).toEqual({
			token,
			submissionId: id,
			message: "Nový text.\nĎakujem!",
			market: "CA",
		});
		const h = new Headers(options?.headers);
		expect(h.get("cf-access-client-id")).toBe("access-id");
		expect(h.get("cf-access-client-secret")).toBe("access-secret");
		expect(h.get("x-maky-forms-submission-id")).toBe(id);
		expect(h.get("x-maky-forms-signature")).toBe(
			signFormsRequest(secret, h.get("x-maky-forms-timestamp")!, raw),
		);
	});

	it("refuses disabled or unknown channels, malformed values and empty messages locally", async () => {
		for (const channel of ["fr-eur", "constructor", "sk", ""]) {
			expect(await sendReply(channel, token, id, "Test")).toBe("unavailable");
		}
		for (const bad of [token + "f", token.slice(1), token.toUpperCase(), ""]) {
			expect(await sendReply("sk-eur", bad, id, "text")).toBe("badLink");
		}
		for (const text of ["", " \n ", "a\0b", "a\u001bb", "x".repeat(10_001)]) {
			expect(await sendReply("sk-eur", token, id, text)).toBe("invalid");
		}
		expect(await sendReply("sk-eur", token, "wrong", "text")).toBe("invalid");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("blocks repeated invalid tries before the gateway", async () => {
		for (let i = 0; i < 12; i++) expect(await sendReply("sk-eur", "", id, "test")).toBe("badLink");
		expect(await sendReply("sk-eur", token, id, "test")).toBe("blocked");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("only accepts explicit 200 acknowledgements and never echoes provider errors", async () => {
		for (const status of [400, 404, 409, 410]) {
			post({ ok: false, error: { message: "private data" } }, status);
			expect(await sendReply("sk-eur", token, id, "text")).toBe("badLink");
		}
		for (const status of [201, 302, 500, 503]) {
			post({ ok: true }, status);
			expect(await sendReply("sk-eur", token, id, "text")).toBe("unavailable");
		}
		post({ ok: false });
		expect(await sendReply("sk-eur", token, id, "text")).toBe("unavailable");
		expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private data");
		expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(token);
	});

	it("retains the same body on a retry after an uncertain result", async () => {
		fetchMock.mockRejectedValueOnce(new Error("network"));
		post({ ok: true });
		expect(await sendReply("sk-eur", token, id, "text")).toBe("unavailable");
		expect(await sendReply("sk-eur", token, id, "text")).toBe("received");
		expect(fetchMock.mock.calls[0][1]?.body).toBe(fetchMock.mock.calls[1][1]?.body);
	});

	it("keeps the original contact flow and checks its acknowledgement against the submitted id", async () => {
		const { default: accepted } = await import(
			"@/lib/forms/__fixtures__/forms-backend-v1/fixtures/contact-create-pending.response.json"
		);
		const { default: input } = await import(
			"@/lib/forms/__fixtures__/forms-backend-v1/fixtures/contact-guest.request.json"
		);
		const submission = { ...input, source: "guest", topic: "productAdvice" } as const;
		post(accepted, 201);
		expect((await submitContactToPayload(submission)).status).toBe("ok");
		expect(fetchMock.mock.calls[0][0]).toBe("https://cms.example.test/api/forms/contact");
		post(accepted, 201);
		expect((await submitContactToPayload({ ...submission, submissionId: id })).status).toBe("unavailable");
	});
});
