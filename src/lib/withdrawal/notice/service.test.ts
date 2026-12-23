import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type NoticeDraft, type PrepareResult } from "./notice";
import { type NoticeSession } from "./service";

const verifyOrderSelection = vi.hoisted(() => vi.fn());
vi.mock("../account-orders", () => ({ verifyOrderSelection }));
const brokenDisk = vi.hoisted(() => ({ current: false }));
vi.mock("./attempt-store", async (importOriginal) => {
	const original = await importOriginal<typeof import("./attempt-store")>();
	return {
		...original,
		createAttempt: (...args: Parameters<typeof original.createAttempt>) =>
			brokenDisk.current ? Promise.reject(new Error("ENOSPC")) : original.createAttempt(...args),
	};
});

const { confirmNotice, prepareNotice, recoverNotice } = await import("./service");
const { findUnsettledAttempt, SETTLED_KEPT_MS, sweepAttempts, UNSETTLED_KEPT_MS } = await import(
	"./attempt-store"
);

const PACK = join(
	fileURLToPath(new URL("../../forms/", import.meta.url)),
	"__fixtures__/withdrawal-notice-v3/fixtures",
);
const fixture = (name: string) => readFileSync(join(PACK, name), "utf8");
const answer = (name: string) => () => new Response(fixture(name), { status: Number(name.split(".")[1]) });

const JANA: NoticeSession = { channel: "sk-eur", browser: "a".repeat(32), user: "jana" };
const GUEST: NoticeSession = { ...JANA, user: null };
const IVAN: NoticeSession = { ...JANA, user: "ivan" };
const OTHER_BROWSER: NoticeSession = { ...JANA, browser: "b".repeat(32) };

const contact = { name: "Jana Príkladová", email: "jana@example.test", phone: "", note: "Súkromná poznámka" };
const MANUAL: NoticeDraft = {
	contact,
	order: {
		kind: "manual",
		identification: "ORD-4821",
		rows: [{ key: "1", productName: "Snehové reťaze", quantity: "1", sku: "" }],
	},
	scope: "selectedItems",
	website: "",
};
const VERIFIED: NoticeDraft = {
	...MANUAL,
	order: { kind: "verified", orderId: "order-4821", lines: [{ orderLineId: "line-205", quantity: "1" }] },
};
const ORDER = {
	userId: "jana",
	saleorOrderId: "order-4821",
	orderNumber: "ORD-4821",
	lines: [{ id: "line-205", productName: "Snehové reťaze · 205/55 R16 · súprava", sku: null, quantity: 1 }],
	customerOrderItems: [{ name: "Snehové reťaze · 205/55 R16 · súprava", quantity: 2 }],
};

let dir: string;
let calls: { path: string; body: string; headers: Record<string, string>; redirect: string }[];
let respond: (() => Response | Promise<Response>)[];
let logs: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "withdrawal-service-"));
	vi.stubEnv("WITHDRAWAL_EXPERIENCE", "returns-v3");
	vi.stubEnv("WITHDRAWAL_ATTEMPTS_DIR", dir);
	vi.stubEnv("PAYLOAD_CMS_URL", "https://cms.example.test/");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_ID", "access-id");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_SECRET", "access-secret");
	vi.stubEnv("MAKY_FORMS_HMAC_SECRET", "a-test-secret-that-is-long-enough");
	vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-15T09:35:00.000Z") });
	brokenDisk.current = false;
	calls = [];
	respond = [];
	logs = "";
	for (const level of ["error", "warn", "log"] as const) {
		vi.spyOn(console, level).mockImplementation((...args) => void (logs += `${args.join(" ")}\n`));
	}
	vi.stubGlobal(
		"fetch",
		async (url: string, init: { body: string; headers: Record<string, string>; redirect: string }) => {
			calls.push({ path: new URL(url).pathname, ...init });
			const next = respond.shift();
			if (!next) throw new Error(`Unexpected request to ${url}`);
			return next();
		},
	);
	verifyOrderSelection.mockResolvedValue({ ok: true, value: ORDER });
});
afterEach(() => {
	expect(logs).not.toMatch(/Jana|example\.test|poznámka|ORD-|access-secret|a-test-secret|Snehov/);
	rmSync(dir, { recursive: true, force: true });
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

async function review(draft: NoticeDraft, session: NoticeSession) {
	const prepared = await prepareNotice(draft, session);
	expect(prepared.status).toBe("review");
	return prepared as Extract<PrepareResult, { status: "review" }>;
}
const timeout = () => Promise.reject(new DOMException("late", "TimeoutError"));

describe("review", () => {
	it("creates nothing, wherever it is asked for", async () => {
		const first = await review(MANUAL, GUEST);
		const second = await review(MANUAL, { ...GUEST, browser: "c".repeat(32) });
		expect(first.reference).not.toBe(second.reference);
		expect(calls).toEqual([]);
		expect(readdirSync(dir)).toEqual([]);
	});

	it("hands the browser a token that shows nothing and cannot be edited", async () => {
		const { token } = await review(MANUAL, GUEST);
		expect(Buffer.from(token, "base64url").toString("latin1")).not.toContain("Jana");
		const broken = token.slice(0, -4) + (token.endsWith("AAAA") ? "BBBB" : "AAAA");
		expect(await confirmNotice(broken, GUEST)).toEqual({ status: "reviewAgain", reason: "expired" });
		expect(await confirmNotice("nonsense", GUEST)).toEqual({ status: "reviewAgain", reason: "expired" });
		expect(calls).toEqual([]);
	});

	it.each([
		["the switch is off", { WITHDRAWAL_EXPERIENCE: "returns-v2" }],
		["the switch has a typo", { WITHDRAWAL_EXPERIENCE: "returns-v3 " }],
		["the release gate is closed", { NODE_ENV: "production" }],
		["there is nowhere to keep the attempt", { WITHDRAWAL_ATTEMPTS_DIR: "/dev/null/attempts" }],
	])("is refused before the customer confirms anything when %s", async (_name, env) => {
		for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
		expect(await prepareNotice(MANUAL, GUEST)).toEqual({ status: "off" });
	});

	it("does not pretend to accept a filled hidden field", async () => {
		expect(await prepareNotice({ ...MANUAL, website: "x" }, GUEST)).toEqual({ status: "honeypot" });
	});

	it.each([
		["orderNotVerified", "order"],
		["lineNotVerified", "selection"],
		["quantity", "selection"],
		["nameTooLong", "selection"],
		["unavailable", "unavailable"],
	])("says %s without repairing the selection", async (problem, shown) => {
		verifyOrderSelection.mockResolvedValue({ ok: false, problem });
		expect(await prepareNotice(VERIFIED, JANA)).toEqual({ status: "orderProblem", problem: shown });
	});
});

describe("confirmation", () => {
	it("keeps the exact bytes before the first request and sends them once", async () => {
		const { token, reference } = await review(VERIFIED, JANA);
		vi.setSystemTime(new Date("2026-12-15T09:36:01.234Z"));
		respond.push(() => {
			const files = readdirSync(dir);
			expect(files).toEqual([`${JANA.browser}.${reference}.open`]);
			const stored = readFileSync(join(dir, files[0]!), "utf8");
			expect(stored).not.toMatch(/Jana|example/);
			expect(statSync(join(dir, files[0]!)).mode & 0o777).toBe(0o600);
			return answer("created.201.json")();
		});
		const result = await confirmNotice(token, JANA);
		expect(result).toMatchObject({
			status: "received",
			receipt: { submissionNumber: "ODS-2026-000123", duplicate: false },
		});

		expect(calls).toHaveLength(1);
		expect(calls[0]!.redirect).toBe("manual");
		expect(calls[0]!.headers["X-Maky-Forms-Submission-Id"]).toBe(reference);
		expect(calls[0]!.headers["X-Maky-Forms-Timestamp"]).toBe("1797327361");
		expect(JSON.parse(calls[0]!.body)).toMatchObject({
			submissionId: reference,
			noticeSentAt: "2026-12-15T09:36:01.234Z",
			items: [{ orderLineId: "line-205", quantity: 1 }],
		});
		// The content is gone as soon as the CMS has it.
		expect(readdirSync(dir)).toEqual([`${JANA.browser}.${reference}.settled`]);
	});

	it("looks instead of sending when the same confirmation comes twice", async () => {
		const { token, reference } = await review(MANUAL, GUEST);
		let finish = (_response: Response) => {};
		respond.push(() => new Promise<Response>((resolve) => (finish = resolve)), answer("not-found.404.json"));
		const first = confirmNotice(token, GUEST);
		await vi.waitFor(() => expect(calls).toHaveLength(1));
		// The CMS does not have it YET, so "missing" must not be said.
		expect(await confirmNotice(token, GUEST)).toEqual({ status: "uncertain" });
		finish(answer("created.201.json")());
		expect((await first).status).toBe("received");

		respond.push(answer("duplicate.200.json"));
		expect(await confirmNotice(token, GUEST)).toMatchObject({
			status: "received",
			receipt: { duplicate: true },
		});
		expect(calls.map((call) => call.path)).toEqual([
			"/api/forms/withdrawal",
			"/api/forms/withdrawal/status",
			"/api/forms/withdrawal/status",
		]);
		expect(readdirSync(dir)).toEqual([`${GUEST.browser}.${reference}.settled`]);
	});

	it("lets only one of two simultaneous confirmations send", async () => {
		const { token } = await review(MANUAL, GUEST);
		respond.push(answer("created.201.json"), answer("duplicate.200.json"));
		await Promise.all([confirmNotice(token, GUEST), confirmNotice(token, GUEST)]);
		expect(calls.filter((call) => call.path === "/api/forms/withdrawal")).toHaveLength(1);
	});

	it("asks for a new review when the order changed since the last one", async () => {
		const { token } = await review(VERIFIED, JANA);
		verifyOrderSelection.mockResolvedValue({
			ok: true,
			value: { ...ORDER, lines: [{ ...ORDER.lines[0]!, productName: "Iný názov" }] },
		});
		expect(await confirmNotice(token, JANA)).toEqual({ status: "reviewAgain", reason: "changed" });
		verifyOrderSelection.mockResolvedValue({ ok: false, problem: "lineNotVerified" });
		expect(await confirmNotice(token, JANA)).toEqual({ status: "orderProblem", problem: "selection" });
		expect(calls).toEqual([]);
		expect(readdirSync(dir)).toEqual([]);
	});

	it("asks for a new review when a release brought other instructions", async () => {
		const { token } = await review(MANUAL, GUEST);
		vi.resetModules();
		vi.doMock("./notice", async (load) => ({
			...(await load<typeof import("./notice")>()),
			NOTICE_LEGAL_VERSION: "withdrawal-sk-v4",
		}));
		const released = await import("./service");
		vi.doUnmock("./notice");
		expect(await released.confirmNotice(token, GUEST)).toEqual({ status: "reviewAgain", reason: "changed" });
		expect(calls).toEqual([]);
	});

	it("asks for a new review after two hours", async () => {
		const { token } = await review(MANUAL, GUEST);
		vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000 + 1);
		expect(await confirmNotice(token, GUEST)).toEqual({ status: "reviewAgain", reason: "expired" });
	});

	it("never turns an account order into a manual one by itself", async () => {
		const { token } = await review(VERIFIED, JANA);
		expect(await confirmNotice(token, GUEST)).toEqual({ status: "sessionLost" });
		expect(await confirmNotice(token, IVAN)).toEqual({ status: "identityChanged" });
		expect(await confirmNotice(token, OTHER_BROWSER)).toEqual({ status: "reviewAgain", reason: "expired" });
		expect(calls).toEqual([]);
	});

	it("sends a notice described by hand after a sign-out, but not for another customer", async () => {
		const { token } = await review(MANUAL, JANA);
		expect(await confirmNotice(token, IVAN)).toEqual({ status: "identityChanged" });
		respond.push(answer("created.201.json"));
		expect((await confirmNotice(token, GUEST)).status).toBe("received");
	});

	it("says that nothing is stored only for a proven refusal of a first attempt", async () => {
		const { token } = await review(MANUAL, GUEST);
		respond.push(answer("not-ready.503.json"));
		expect(await confirmNotice(token, GUEST)).toEqual({ status: "notStored" });
		expect(readdirSync(dir)).toEqual([]);
	});

	it("says that nothing is stored when the attempt itself could not be written", async () => {
		const { token } = await review(MANUAL, GUEST);
		brokenDisk.current = true;
		expect(await confirmNotice(token, GUEST)).toEqual({ status: "notStored" });
		expect(calls).toEqual([]);
	});

	it("does not say that nothing was sent when the form is switched off after the first click", async () => {
		const sent = await review(MANUAL, GUEST);
		const waiting = await review(MANUAL, GUEST);
		respond.push(answer("created.201.json"), answer("duplicate.200.json"));
		expect((await confirmNotice(sent.token, GUEST)).status).toBe("received");

		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("WITHDRAWAL_BACKEND_LIVE", "");
		expect((await confirmNotice(sent.token, GUEST)).status).toBe("received");
		expect(await confirmNotice(waiting.token, GUEST)).toEqual({ status: "off" });
		expect(calls.map((call) => call.path)).toEqual(["/api/forms/withdrawal", "/api/forms/withdrawal/status"]);
	});

	it("does not send and does not guess when the store cannot be read", async () => {
		const { token } = await review(MANUAL, GUEST);
		vi.stubEnv("WITHDRAWAL_ATTEMPTS_DIR", "/dev/null/attempts");
		expect(await confirmNotice(token, GUEST)).toEqual({ status: "uncertain" });
		expect(calls).toEqual([]);
	});

	it.each<[string, () => Response | Promise<Response>]>([
		["a time limit", timeout],
		["a lost connection", () => Promise.reject(new TypeError("fetch failed"))],
		[
			"a redirect to a sign-in page",
			() => new Response("<html>", { status: 302, headers: { location: "https://login.test" } }),
		],
		["a page instead of JSON", () => new Response("<html>ok</html>", { status: 200 })],
		[
			"an incomplete success",
			() => Response.json({ ok: true, duplicate: false, submission: {} }, { status: 201 }),
		],
		["a success that contradicts itself", () => new Response(fixture("duplicate.200.json"), { status: 201 })],
		[
			"an unknown server error",
			() => Response.json({ ok: false, error: { code: "FORMS_INTERNAL_ERROR" } }, { status: 500 }),
		],
		[
			"an unknown code",
			() => Response.json({ ok: false, error: { code: "SOMETHING_NEW" } }, { status: 400 }),
		],
		["an endless answer", () => new Response("x".repeat(5_000_000), { status: 201 })],
	])("claims neither success nor failure after %s", async (_name, response) => {
		const { token, reference } = await review(MANUAL, GUEST);
		respond.push(response);
		expect(await confirmNotice(token, GUEST)).toEqual({ status: "uncertain" });
		expect(readdirSync(dir)).toEqual([`${GUEST.browser}.${reference}.open`]);
	});
});

describe("finding out what happened", () => {
	/** Confirmed, stored by the CMS, and the answer lost on the way back. */
	async function lost(session = GUEST, draft = MANUAL) {
		const { token, reference } = await review(draft, session);
		respond.push(timeout);
		expect((await confirmNotice(token, session)).status).toBe("uncertain");
		return reference;
	}

	it("returns the original confirmation from a new process, long after, without a new order lookup", async () => {
		const reference = await lost(JANA, VERIFIED);
		const original = calls[0]!.body;
		verifyOrderSelection.mockClear();
		vi.setSystemTime(Date.now() + 26 * 60 * 60 * 1000);
		vi.resetModules();
		const restarted = await import("./service");

		respond.push(answer("duplicate.200.json"));
		expect(await restarted.recoverNotice(reference, "check", JANA)).toMatchObject({
			status: "received",
			receipt: {
				submissionNumber: "ODS-2026-000123",
				duplicate: true,
				noticeSentAt: "2026-12-15T09:35:00.000Z",
			},
		});
		expect(calls[1]!.path).toBe("/api/forms/withdrawal/status");
		expect(verifyOrderSelection).not.toHaveBeenCalled();
		expect(original).toContain('"noticeSentAt":"2026-12-15T09:35:00.000Z"');
	});

	it("completes a missing notice with the same bytes and a fresh signature", async () => {
		const reference = await lost();
		vi.setSystemTime(Date.now() + 60 * 60 * 1000);
		respond.push(answer("not-found.404.json"));
		expect(await recoverNotice(reference, "check", GUEST)).toEqual({ status: "missing" });
		respond.push(answer("created.201.json"));
		expect((await recoverNotice(reference, "complete", GUEST)).status).toBe("received");
		expect(calls[2]!.body).toBe(calls[0]!.body);
		expect(calls[2]!.headers["X-Maky-Forms-Timestamp"]).not.toBe(calls[0]!.headers["X-Maky-Forms-Timestamp"]);
		expect(calls[2]!.headers["X-Maky-Forms-Signature"]).not.toBe(calls[0]!.headers["X-Maky-Forms-Signature"]);
	});

	it("keeps the earlier uncertainty when a later request is refused", async () => {
		const reference = await lost();
		respond.push(answer("not-ready.503.json"));
		expect(await recoverNotice(reference, "complete", GUEST)).toEqual({ status: "uncertain" });
		expect(readdirSync(dir)).toEqual([`${GUEST.browser}.${reference}.open`]);
	});

	it("says that a notice is stored while its confirmation is not ready, and finishes it once", async () => {
		const { token, reference } = await review(MANUAL, GUEST);
		respond.push(answer("confirmation-pending.503.json"));
		expect(await confirmNotice(token, GUEST)).toEqual({ status: "stored" });
		respond.push(answer("duplicate.200.json"));
		expect((await recoverNotice(reference, "complete", GUEST)).status).toBe("received");
		expect(calls[1]!.body).toBe(calls[0]!.body);
	});

	it("reports a conflict without a new identity and without the stored content", async () => {
		const reference = await lost();
		respond.push(answer("conflict.409.json"));
		expect(await recoverNotice(reference, "check", GUEST)).toEqual({ status: "conflict" });
		expect(readdirSync(dir)).toEqual([`${GUEST.browser}.${reference}.open`]);
	});

	it("shows nothing to another browser, another customer or after a sign-out", async () => {
		const reference = await lost(JANA, VERIFIED);
		expect(await recoverNotice(reference, "check", OTHER_BROWSER)).toEqual({ status: "noAttempt" });
		expect(await recoverNotice(reference, "complete", IVAN)).toEqual({ status: "denied", signIn: false });
		expect(await recoverNotice(reference, "check", GUEST)).toEqual({ status: "denied", signIn: true });
		expect(await recoverNotice("../../etc/passwd", "check", JANA)).toEqual({ status: "noAttempt" });
		expect(calls).toHaveLength(1);
	});

	it("still works when new notices are switched off", async () => {
		const reference = await lost();
		vi.stubEnv("WITHDRAWAL_EXPERIENCE", "returns-v2");
		respond.push(answer("duplicate.200.json"));
		expect((await recoverNotice(reference, "check", GUEST)).status).toBe("received");
	});

	it("does not open an attempt that was swapped or damaged on the disk", async () => {
		const reference = await lost();
		const second = await lost();
		const path = (id: string) => join(dir, `${GUEST.browser}.${id}.open`);
		writeFileSync(path(reference), readFileSync(path(second)));
		expect(await recoverNotice(reference, "check", GUEST)).toEqual({ status: "noAttempt" });
		writeFileSync(path(second), "damaged");
		expect(await recoverNotice(second, "check", GUEST)).toEqual({ status: "noAttempt" });
	});

	it("finds an unsettled attempt of the same browser and sign-in once it is not in flight", async () => {
		const reference = await lost();
		expect(await findUnsettledAttempt(GUEST.browser, null, "sk-eur")).toBeNull();
		vi.setSystemTime(Date.now() + 61_000);
		expect((await findUnsettledAttempt(GUEST.browser, null, "sk-eur"))?.submissionId).toBe(reference);
		expect(await findUnsettledAttempt(GUEST.browser, "ivan", "sk-eur")).toBeNull();
		expect(await findUnsettledAttempt(OTHER_BROWSER.browser, null, "sk-eur")).toBeNull();
	});

	it("deletes attempts past their time and counts the ones nobody knows the result of", async () => {
		const start = Date.now();
		await lost();
		const { token } = await review(MANUAL, GUEST);
		respond.push(answer("created.201.json"));
		await confirmNotice(token, GUEST);
		expect(readdirSync(dir)).toHaveLength(2);

		expect(await sweepAttempts(start + 90 * 60_000)).toEqual({ unsettled: 1, oldestMinutes: 90 });
		expect(logs).toContain('[withdrawal] unsettled-attempts {"unsettled":1,"oldestMinutes":90}');
		await sweepAttempts(start + SETTLED_KEPT_MS + 1);
		expect(readdirSync(dir).map((name) => name.split(".")[2])).toEqual(["open"]);
		await sweepAttempts(start + UNSETTLED_KEPT_MS + 1);
		expect(readdirSync(dir)).toEqual([]);
	});
});
