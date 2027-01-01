import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContractSchemaValidator } from "../../forms/contract-schema-validator";
import { type CaseCommand, type CaseProof, readPickupDraft } from "./case";

/**
 * Both sides of `withdrawal-case-v1`: every request that can leave this shop, and every answer
 * maky-cms published. Who may ask is part of it, so the proofs go through the real service.
 */
const PACK = join(fileURLToPath(new URL("../../forms/", import.meta.url)), "__fixtures__/withdrawal-case-v1");
const MANIFEST_SHA256 = "acef1c9ccb09b6e168c84f5d7aa22a0ba8e8fcf4141a3cf2c3b4c8bb25a58879";

const read = (path: string) => readFileSync(join(PACK, path), "utf8");
const json = (path: string) => JSON.parse(read(path)) as Record<string, unknown>;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const validator = (path: string) => new ContractSchemaValidator(json(path));
const request = validator("case.request.schema.json");
const linkRequest = validator("case-link.request.schema.json");
const response = validator("case.response.schema.json");

const jar = vi.hoisted(() => new Map<string, string>());
const setCookie = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({
	cookies: async () => ({
		get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
		set: (name: string, value: string, options: object) => {
			jar.set(name, value);
			setCookie(name, value, options);
		},
	}),
}));
const loadOwnedOrder = vi.hoisted(() => vi.fn());
vi.mock("../account-orders", () => ({ loadOwnedOrder }));
const readNoticeSession = vi.hoisted(() => vi.fn());
vi.mock("../notice/session", () => ({ readNoticeSession }));
const readAttempt = vi.hoisted(() => vi.fn());
vi.mock("../notice/attempt-store", () => ({ readAttempt }));

const { followCase, openCaseLink, readCaseCommand, readCaseProof, requestCaseLink } = await import(
	"./service"
);

const TOKEN = "b".repeat(64);
const REFERENCE = "0190f5a4-7c1e-7c3a-9f3b-0d1e2f3a4b5c";
const ORDER = "T3JkZXI6dGVzdC00ODIx";
const pickup = readPickupDraft({
	street: "  Testovacia   12 ",
	city: "Žilina",
	zip: "010 01",
	phone: "",
	note: "Druhé\r\nposchodie",
});
if (!pickup.ok) throw new Error("the draft is valid");
const command = (action: CaseCommand["action"]): CaseCommand => ({
	requestId: "7d0a4f0e-5a55-4f0c-9a0e-3c2c1f6b7a10",
	submissionNumber: "ODS-2026-004821",
	action,
});
const answers: Record<CaseProof["kind"], CaseProof> = {
	attempt: { kind: "attempt", reference: REFERENCE },
	account: { kind: "account", orderId: ORDER },
	link: { kind: "link" },
};

let sent: { url: string; headers: Record<string, string>; body: string }[];
let reply: () => Response | Promise<Response>;

beforeEach(() => {
	vi.stubEnv("WITHDRAWAL_CASES", "true");
	vi.stubEnv("PAYLOAD_CMS_URL", "https://cms.example.test");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_ID", "id");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_SECRET", "secret");
	vi.stubEnv("MAKY_FORMS_HMAC_SECRET", "a-test-secret-that-is-long-enough");
	jar.clear();
	setCookie.mockClear();
	vi.spyOn(console, "error").mockImplementation(() => {});
	loadOwnedOrder.mockResolvedValue({ status: "ok", order: { id: ORDER } });
	readNoticeSession.mockResolvedValue({ channel: "sk-eur", browser: "a", user: null });
	readAttempt.mockResolvedValue({
		channel: "sk-eur",
		user: null,
		submissionId: REFERENCE,
		requestSha256: "a".repeat(64),
	});
	sent = [];
	reply = () => new Response(read("fixtures/quoted.200.json"), { status: 200 });
	vi.stubGlobal("fetch", async (url: string, init: { body: string; headers: Record<string, string> }) => {
		sent.push({ url, headers: init.headers, body: init.body });
		return reply();
	});
});

describe("the vendored withdrawal-case-v1 pack", () => {
	it("is exactly the revision this client was written against", () => {
		expect(sha256(read("manifest.json"))).toBe(MANIFEST_SHA256);
		expect(read("PROVENANCE.md")).toContain(MANIFEST_SHA256);
		const { artifacts } = json("manifest.json") as { artifacts: Record<string, string> };
		for (const [path, digest] of Object.entries(artifacts)) expect(sha256(read(path)), path).toBe(digest);
		const walk = (dir: string): string[] =>
			readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
				entry.isDirectory() ? walk(join(dir, entry.name)) : [relative(PACK, join(dir, entry.name))],
			);
		expect(walk(PACK).sort()).toEqual([...Object.keys(artifacts), "PROVENANCE.md", "manifest.json"].sort());
	});

	it.each(readdirSync(join(PACK, "fixtures")))("%s passes the validator used here", (name) => {
		const schema = name.endsWith(".200.json")
			? response
			: name.startsWith("case-link")
				? linkRequest
				: request;
		if (!name.endsWith(".404.json")) expect(schema.validate(json(`fixtures/${name}`))).toEqual([]);
	});
});

describe("the request that leaves the server", () => {
	beforeEach(async () => {
		await openCaseLink("sk-eur", TOKEN);
		sent = [];
	});

	it.each(["attempt", "account", "link"] as const)("is valid for the proof by %s", async (kind) => {
		for (const action of [
			null,
			pickup.action,
			{ type: "decideQuote", digest: "c".repeat(64), decision: "declined" } as const,
		]) {
			const answer = await followCase("sk-eur", answers[kind], action && command(action));
			expect(answer.status).toBe("ok");
			const { body, url } = sent.at(-1)!;
			expect(url).toBe("https://cms.example.test/api/forms/withdrawal/case");
			expect(request.validate(JSON.parse(body))).toEqual([]);
		}
		expect(sent).toHaveLength(3);
		expect(sent[1]!.body).toContain('"zip":"01001"');
		// A repeated answer keeps its id, two looks at the status never share one.
		const ids = sent.map(({ body }) => (JSON.parse(body) as { requestId: string }).requestId);
		expect(ids.slice(1)).toEqual([command(pickup.action).requestId, command(pickup.action).requestId]);
		expect(ids[0]).not.toBe(ids[1]);
	});

	it("asks for a link in the form the contract wants", async () => {
		reply = () => new Response('{"ok":true}', { status: 200 });
		expect(await requestCaseLink("sk-eur", " ods-2026-004821 ", " jana@example.test ")).toEqual({
			status: "sent",
		});
		expect(sent[0]!.url).toBe("https://cms.example.test/api/forms/withdrawal/case-link");
		expect(linkRequest.validate(JSON.parse(sent[0]!.body))).toEqual([]);
	});
});

describe("who may ask", () => {
	it("keeps the link in a cookie no script can read, and only when it works", async () => {
		reply = () => new Response(read("fixtures/not-found.404.json"), { status: 404 });
		expect(await openCaseLink("sk-eur", TOKEN)).toEqual({ status: "denied" });
		expect(setCookie).not.toHaveBeenCalled();
		reply = () => new Response(read("fixtures/quoted.200.json"), { status: 200 });
		expect((await openCaseLink("sk-eur", TOKEN)).status).toBe("ok");
		const [name, value, options] = setCookie.mock.calls[0]!;
		expect(name).toBe("maky_withdrawal_case");
		expect(value).not.toContain(TOKEN);
		expect(options).toMatchObject({ httpOnly: true, sameSite: "strict", path: "/api/withdrawal" });
	});

	it.each([
		["a browser without a link", "link", () => {}],
		["a link somebody made up", "link", () => jar.set("maky_withdrawal_case", TOKEN)],
		["a browser without the attempt", "attempt", () => readAttempt.mockResolvedValue(null)],
		["a browser without its key", "attempt", () => readNoticeSession.mockResolvedValue(null)],
		[
			"another account than the one that sent it",
			"attempt",
			() => readNoticeSession.mockResolvedValue({ channel: "sk-eur", browser: "a", user: "eva" }),
		],
		["a foreign order", "account", () => loadOwnedOrder.mockResolvedValue({ status: "denied" })],
	] as const)("refuses %s without asking the CMS", async (_who, kind, arrange) => {
		arrange();
		expect(await followCase("sk-eur", answers[kind], command(pickup.action))).toEqual({ status: "denied" });
		expect(sent).toEqual([]);
	});

	it("does not call an unavailable Saleor a foreign order", async () => {
		loadOwnedOrder.mockResolvedValue({ status: "unavailable" });
		expect(await followCase("sk-eur", answers.account, null)).toEqual({ status: "unavailable" });
		expect(sent).toEqual([]);
	});

	it("does nothing while it is switched off or on another market", async () => {
		const all = async (channel: string) => [
			await followCase(channel, answers.attempt, null),
			await openCaseLink(channel, TOKEN),
			await requestCaseLink(channel, "ODS-2026-004821", "jana@example.test"),
		];
		expect(await all("cz-czk")).toEqual(Array(3).fill({ status: "off" }));
		vi.stubEnv("WITHDRAWAL_CASES", "");
		expect(await all("sk-eur")).toEqual(Array(3).fill({ status: "off" }));
		expect(sent).toEqual([]);
	});

	it("reads only what the page of this shop can send", () => {
		const action = { type: "decideQuote", digest: "c".repeat(64), decision: "accepted" };
		const good = { ...command(pickup.action), action };
		expect(readCaseCommand(good)).toEqual(good);
		for (const bad of [
			null,
			{ ...good, submissionNumber: "4821" },
			{ ...good, requestId: "1" },
			{ ...good, action: { ...action, decision: "yes" } },
			{ ...good, action: { ...action, digest: "" } },
			{ ...good, action: { type: "requestPickup", address: { street: "", city: "", zip: "" } } },
			{ ...good, action: { type: "refund" } },
		]) {
			expect(readCaseCommand(bad)).toBeNull();
		}
		for (const bad of [
			null,
			{},
			{ kind: "number" },
			{ kind: "attempt", reference: "x" },
			{ kind: "account" },
		]) {
			expect(readCaseProof(bad)).toBeNull();
		}
	});
});

describe("the answer", () => {
	const look = () => followCase("sk-eur", answers.account, null);

	it.each(["quoted", "booked", "refunded", "account-without-case"])(
		"reads %s as it was published",
		async (name) => {
			reply = () => new Response(read(`fixtures/${name}.200.json`), { status: 200 });
			expect(await look()).toEqual({ status: "ok", cases: json(`fixtures/${name}.200.json`).cases });
		},
	);

	it.each([
		["WITHDRAWAL_CASE_OFF", 503, "off"],
		["WITHDRAWAL_CASE_NOT_FOUND", 404, "denied"],
		["WITHDRAWAL_QUOTE_NOT_AVAILABLE", 409, "changed"],
		["WITHDRAWAL_CASE_CLOSED", 409, "changed"],
		["INVALID_REQUEST", 400, "invalid"],
		["UNSUPPORTED_WITHDRAWAL_CASE_CONTRACT", 409, "unavailable"],
		["FORMS_INTERNAL_ERROR", 500, "unavailable"],
	])("turns %s into what the customer needs to know", async (code, status, expected) => {
		reply = () => Response.json({ ok: false, error: { code, message: "x" } }, { status });
		expect(await look()).toEqual({ status: expected });
	});

	it("never shows a booking, a price or a payment that lacks its proof", async () => {
		const [quoted] = json("fixtures/quoted.200.json").cases as [Record<string, object>];
		const [refunded] = json("fixtures/refunded.200.json").cases as [Record<string, object>];
		const broken = [
			{ ...quoted, pickup: { ...quoted.pickup, state: "booked" } },
			{ ...quoted, pickup: { ...quoted.pickup, quote: null } },
			{ ...quoted, next: "handOver" },
			{ ...refunded, payments: [{ amountMinor: 49900, currency: "EUR" }] },
			{
				...refunded,
				payments: [{ amountMinor: 499.5, currency: "EUR", paidAt: "2027-01-04T08:55:00.000Z" }],
			},
			{ ...quoted, status: "unknown" },
		];
		for (const item of broken) {
			reply = () => Response.json({ ok: true, cases: [item] });
			expect(await look()).toEqual({ status: "unavailable" });
		}
	});

	it("does not take silence or an older CMS for an answer", async () => {
		const replies = [
			() => Promise.reject(new Error("socket hang up")),
			() => Response.json({ errors: [{ message: "Route not found" }] }, { status: 404 }),
			() => new Response("<html>login</html>", { status: 200 }),
		];
		for (const one of replies) {
			reply = one;
			expect(await look()).toEqual({ status: "unavailable" });
		}
	});
});
