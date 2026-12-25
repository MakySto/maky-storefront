import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Attempt } from "./attempt-store";

vi.mock("../account-orders", () => ({ verifyOrderSelection: vi.fn() }));

const PACK = join(
	fileURLToPath(new URL("../../forms/", import.meta.url)),
	"__fixtures__/withdrawal-notice-v3/fixtures",
);
const answer = (name: string) => () =>
	new Response(readFileSync(join(PACK, name), "utf8"), { status: Number(name.split(".")[1]) });
const refusal = (status: number, code: string) => () =>
	Response.json({ ok: false, error: { code } }, { status });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = new Date("2026-12-15T22:59:30.000Z").getTime();
const SECRET = "a-test-secret-that-is-long-enough";
const NEXT_SECRET = "the-next-test-secret-that-is-long";

const RAW = `{"experienceVersion":"returns-v3","customer":{"name":"Jana Príkladová"},"noticeSentAt":"2026-12-15T22:59:30.000Z"}`;
const attempt = (number = 1, over: Partial<Attempt> = {}): Attempt => ({
	submissionId: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`,
	browser: "a".repeat(32),
	user: "jana",
	channel: "sk-eur",
	createdAt: START,
	requestSha256: "f".repeat(64),
	rawBody: RAW,
	...over,
});

let dir: string;
let calls: { path: string; body: string; signature: string }[];
/** What the CMS answers, by what is asked. */
let onStatus: () => Response | Promise<Response>;
let onSend: () => Response | Promise<Response>;
let logs: string;

/** A server process: its own modules and its own memory, the same directory. */
async function process_() {
	vi.resetModules();
	delete (globalThis as Record<symbol, unknown>)[Symbol.for("maky.withdrawal.attempt-recovery")];
	const [store, recovery, service] = await Promise.all([
		import("./attempt-store"),
		import("./recovery"),
		import("./service"),
	]);
	return { ...store, ...recovery, ...service };
}
type Process = Awaited<ReturnType<typeof process_>>;
let server: Process;

const kinds = () =>
	readdirSync(dir)
		.map((name) => name.split(".").slice(2).join("."))
		.sort();
const sent = () => calls.filter((call) => call.path === "/api/forms/withdrawal");
const asked = () => calls.filter((call) => call.path === "/api/forms/withdrawal/status");
const at = (time: number) => vi.setSystemTime(time);

beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), "withdrawal-recovery-"));
	vi.stubEnv("WITHDRAWAL_EXPERIENCE", "returns-v3");
	vi.stubEnv("WITHDRAWAL_ATTEMPTS_DIR", dir);
	vi.stubEnv("PAYLOAD_CMS_URL", "https://cms.example.test/");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_ID", "access-id");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_SECRET", "access-secret");
	vi.stubEnv("MAKY_FORMS_HMAC_SECRET", SECRET);
	vi.useFakeTimers({ toFake: ["Date"], now: START });
	calls = [];
	logs = "";
	onStatus = answer("not-found.404.json");
	onSend = answer("created.201.json");
	for (const level of ["error", "warn", "log"] as const) {
		vi.spyOn(console, level).mockImplementation((...args) => void (logs += `${args.join(" ")}\n`));
	}
	vi.stubGlobal("fetch", async (url: string, init: { body: string; headers: Record<string, string> }) => {
		const { pathname: path } = new URL(url);
		calls.push({ path, body: init.body, signature: init.headers["X-Maky-Forms-Signature"]! });
		return path.endsWith("/status") ? onStatus() : onSend();
	});
	server = await process_();
});
afterEach(() => {
	expect(logs).not.toMatch(/Jana|access-secret|test-secret/);
	rmSync(dir, { recursive: true, force: true });
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe("a confirmed notice whose answer never came", () => {
	it("is sent by a new process with the same bytes, after midnight, without the customer", async () => {
		// The server stopped between the disk and the request.
		await server.createAttempt(attempt());
		at(START + 2 * MINUTE);
		const restarted = await process_();
		await restarted.recoverAttempts();

		expect(calls.map((call) => call.path)).toEqual(["/api/forms/withdrawal/status", "/api/forms/withdrawal"]);
		expect(JSON.parse(asked()[0]!.body)).toEqual({
			submissionId: attempt().submissionId,
			requestSha256: attempt().requestSha256,
		});
		expect(sent()[0]!.body).toBe(RAW);
		expect(kinds()).toEqual(["settled"]);
		await restarted.recoverAttempts();
		expect(calls).toHaveLength(2);
	});

	it("is only looked up when the CMS already has it", async () => {
		await server.createAttempt(attempt());
		at(START + 2 * MINUTE);
		onStatus = answer("duplicate.200.json");
		await server.recoverAttempts();
		expect(sent()).toEqual([]);
		expect(kinds()).toEqual(["settled"]);
	});

	it("leaves a request alone that may still be on its way", async () => {
		await server.createAttempt(attempt());
		at(START + 30_000);
		await server.recoverAttempts();
		expect(calls).toEqual([]);
	});

	it("has the missing document finished by the same bytes", async () => {
		await server.createAttempt(attempt());
		at(START + 2 * MINUTE);
		onStatus = answer("confirmation-pending.503.json");
		onSend = answer("duplicate.200.json");
		await server.recoverAttempts();
		expect(sent()[0]!.body).toBe(RAW);
		expect(kinds()).toEqual(["settled"]);
	});

	it("goes on while new notices are switched off", async () => {
		await server.createAttempt(attempt());
		at(START + 2 * MINUTE);
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("WITHDRAWAL_EXPERIENCE", "");
		vi.stubEnv("WITHDRAWAL_BACKEND_LIVE", "");
		await server.recoverAttempts();
		expect(kinds()).toEqual(["settled"]);
	});

	it("is shown to the customer who comes back, once", async () => {
		await server.createAttempt(attempt());
		at(START + 2 * MINUTE);
		await server.recoverAttempts();
		const { browser, user, channel, submissionId } = attempt();
		expect((await server.findUnsettledAttempt(browser, user, channel))?.submissionId).toBe(submissionId);
		expect(await server.findUnsettledAttempt(browser, null, channel)).toBeNull();

		onStatus = answer("duplicate.200.json");
		const session = { browser, user, channel };
		expect((await server.recoverNotice(submissionId, "check", session)).status).toBe("received");
		expect(await server.findUnsettledAttempt(browser, user, channel)).toBeNull();
	});
});

describe("what does not prove anything", () => {
	it.each<[string, () => Response | Promise<Response>]>([
		["a time limit", () => Promise.reject(new DOMException("late", "TimeoutError"))],
		[
			"a sign-in page",
			() => new Response("<html>", { status: 302, headers: { location: "https://login.test" } }),
		],
		["a page instead of JSON", () => new Response("<html>ok</html>", { status: 200 })],
		["some other 404", () => new Response("Not Found", { status: 404 })],
		["a 404 with another code", refusal(404, "NOT_FOUND")],
		["a CMS that is not ready", answer("not-ready.503.json")],
	])("sends nothing after %s and asks again later", async (_name, response) => {
		await server.createAttempt(attempt());
		at(START + 2 * MINUTE);
		onStatus = response;
		await server.recoverAttempts();
		await server.recoverAttempts();
		expect(calls).toHaveLength(1);
		expect(kinds()).toEqual(["open", "progress"]);

		at(START + 4 * MINUTE);
		onStatus = answer("not-found.404.json");
		await server.recoverAttempts();
		expect(sent().map((call) => call.body)).toEqual([RAW]);
		expect(kinds()).toEqual(["settled"]);
	});
});

describe("what a person has to look at", () => {
	it("stops at a conflict without another write", async () => {
		await server.createAttempt(attempt());
		at(START + 2 * MINUTE);
		onStatus = answer("conflict.409.json");
		await server.recoverAttempts();
		at(START + DAY);
		await server.recoverAttempts();
		expect(calls).toHaveLength(1);
		const report = await server.attemptReport();
		expect(report.counts).toMatchObject({ open: 1, held: 1, old: 1 });
		expect(report.attempts[0]).toMatchObject({ held: "conflict", tries: 1, nextAt: null });
		expect(report.attention.map(({ problem }) => problem)).toEqual(["held", "old"]);
	});

	it("stops when the CMS will never take these bytes", async () => {
		await server.createAttempt(attempt());
		at(START + 2 * MINUTE);
		onSend = refusal(400, "INVALID_REQUEST");
		await server.recoverAttempts();
		expect((await server.attemptReport()).attempts[0]).toMatchObject({ held: "refused" });
	});

	it("tries less and less often, gives up after about three days and keeps the notice", async () => {
		await server.createAttempt(attempt());
		onStatus = refusal(500, "FORMS_INTERNAL_ERROR");
		for (let time = START; time <= START + 40 * DAY; time += 10 * MINUTE) {
			at(time);
			// Restarts in between change nothing about the count.
			if (time === START + DAY) server = await process_();
			await server.recoverAttempts();
			if ((time - START) % HOUR === 0) await server.sweepSettled();
		}
		expect(calls).toHaveLength(20);
		expect(kinds()).toEqual(["open", "progress"]);
		expect((await server.attemptReport()).counts).toMatchObject({ open: 1, held: 1, overdue: 1 });

		const { submissionId } = attempt();
		expect(await server.decideAttempt("00000000-0000-4000-8000-00000000dead", "close")).toBe(false);
		expect(await server.decideAttempt(submissionId, "retry")).toBe(true);
		expect(await server.decideAttempt(submissionId, "retry")).toBe(false);
		onStatus = answer("not-found.404.json");
		await server.recoverAttempts();
		expect(sent().map((call) => call.body)).toEqual([RAW]);
		expect(kinds()).toEqual(["settled"]);
	});

	it("deletes the content of a notice a person has closed", async () => {
		await server.createAttempt(attempt());
		at(START + 2 * MINUTE);
		onStatus = answer("conflict.409.json");
		await server.recoverAttempts();
		expect(await server.decideAttempt(attempt().submissionId, "close")).toBe(true);
		expect(kinds()).toEqual(["settled"]);
		expect((await server.readAttempt(attempt().browser, attempt().submissionId))?.rawBody).toBeNull();
	});
});

describe("several at once", () => {
	it("lets two workers and the customer end with one stored notice", async () => {
		await server.createAttempt(attempt());
		at(START + 2 * MINUTE);
		const other = await process_();
		// A CMS that keeps one notice per identity and refuses other bytes under it.
		const stored = new Map<string, string>();
		let emails = 0;
		onStatus = () =>
			stored.has(attempt().submissionId) ? answer("duplicate.200.json")() : answer("not-found.404.json")();
		onSend = async () => {
			await new Promise((resolve) => setTimeout(resolve, 5));
			const body = sent().at(-1)!.body;
			if (stored.has(attempt().submissionId)) {
				return stored.get(attempt().submissionId) === body
					? answer("duplicate.200.json")()
					: answer("conflict.409.json")();
			}
			stored.set(attempt().submissionId, body);
			emails++;
			return answer("created.201.json")();
		};
		const { browser, user, channel, submissionId } = attempt();
		const [, , customer] = await Promise.all([
			server.recoverAttempts(),
			other.recoverAttempts(),
			server.recoverNotice(submissionId, "complete", { browser, user, channel }),
		]);
		expect(customer.status).toBe("received");
		expect(emails).toBe(1);
		expect(new Set(sent().map((call) => call.body))).toEqual(new Set([RAW]));
		expect(kinds()).toEqual(["settled"]);
	});

	it("gives an attempt to one worker, and to the next one when the first has stopped", async () => {
		await server.createAttempt(attempt());
		const release = await server.leaseAttempt(attempt());
		expect(release).not.toBeNull();
		expect(await server.leaseAttempt(attempt())).toBeNull();
		await release!();

		await server.leaseAttempt(attempt());
		at(START + 6 * MINUTE);
		const next = await server.leaseAttempt(attempt());
		expect(next).not.toBeNull();
		expect(await server.leaseAttempt(attempt())).toBeNull();
	});

	it("does not start a second notice when a slow second confirmation arrives after the first was stored", async () => {
		expect(await server.createAttempt(attempt())).toBe("created");
		await server.settleAttempt(attempt());
		expect(await server.createAttempt(attempt(1, { createdAt: START + 1 }))).toBe("exists");
		expect(kinds()).toEqual(["settled"]);
	});
});

describe("the report", () => {
	it("says zero only when it has read the store", async () => {
		await server.recoverAttempts();
		expect(await server.attemptReport()).toMatchObject({
			measuredAt: "2026-12-15T22:59:30.000Z",
			store: "ok",
			counts: { open: 0, fresh: 0, old: 0, overdue: 0, held: 0, unreadable: 0, previousKey: 0 },
			oldestMinutes: null,
			attention: [],
		});
		rmSync(dir, { recursive: true });
		const broken = await server.attemptReport();
		expect(broken).toMatchObject({ store: "error", counts: null });
		expect(broken.attention[0]).toMatchObject({ problem: "store-unreadable", owner: "správca webu" });
		await server.recoverAttempts();
		expect(logs).toContain("[withdrawal] attempts-recovery-failed");
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("WITHDRAWAL_ATTEMPTS_DIR", "");
		expect((await server.attemptReport()).store).toBe("off");
	});

	it("tells fresh, old and unreadable apart and shows nothing of a notice", async () => {
		await server.createAttempt(attempt(1));
		at(START + 90 * MINUTE);
		await server.createAttempt(attempt(2, { createdAt: Date.now() }));
		writeFileSync(join(dir, `${"b".repeat(32)}.${attempt(3).submissionId}.open`), "damaged");
		const report = await server.attemptReport();
		expect(report.counts).toMatchObject({ open: 3, fresh: 1, old: 1, unreadable: 1 });
		expect(report.oldestMinutes).toBe(90);
		expect(report.attention.map(({ problem }) => problem)).toEqual(["old", "unreadable", "worker-silent"]);
		expect(JSON.stringify(report)).not.toMatch(/Jana|jana|aaaaaa/);
	});

	it("says when nobody is working", async () => {
		await server.recoverAttempts();
		at(START + 4 * MINUTE);
		expect((await server.attemptReport()).attention.map(({ problem }) => problem)).toEqual(["worker-silent"]);
	});
});

describe("a new signing secret", () => {
	it("finishes what was confirmed under the previous one", async () => {
		await server.createAttempt(attempt());
		const name = readdirSync(dir)[0]!;
		at(START + 2 * MINUTE);
		vi.stubEnv("MAKY_FORMS_HMAC_SECRET", NEXT_SECRET);
		await server.recoverAttempts();
		expect(calls).toEqual([]);
		expect((await server.attemptReport()).counts).toMatchObject({ unreadable: 1 });
		// Unreadable is not finished. It stays, however long it takes.
		await server.sweepSettled(START + 60 * DAY);
		expect(readdirSync(dir)).toContain(name);

		vi.stubEnv("MAKY_FORMS_HMAC_SECRET_PREVIOUS", SECRET);
		expect((await server.attemptReport()).counts).toMatchObject({ unreadable: 0, previousKey: 1 });
		await server.recoverAttempts();
		expect(sent().map((call) => call.body)).toEqual([RAW]);
		expect((await server.attemptReport()).counts).toMatchObject({ open: 0, previousKey: 0 });
		// What is settled now is sealed with the new secret alone.
		vi.stubEnv("MAKY_FORMS_HMAC_SECRET_PREVIOUS", "");
		expect(await server.readAttempt(attempt().browser, attempt().submissionId)).not.toBeNull();
	});
});

describe("keeping", () => {
	it("deletes a settled attempt three days after it was settled and never an open one", async () => {
		await server.createAttempt(attempt(1));
		await server.createAttempt(attempt(2));
		at(START + 5 * DAY);
		await server.settleAttempt(attempt(1));
		await server.sweepSettled();
		expect(kinds()).toEqual(["open", "settled"]);
		await server.sweepSettled(START + 5 * DAY + server.SETTLED_KEPT_MS + 1);
		expect(kinds()).toEqual(["open"]);
		await server.sweepSettled(START + 400 * DAY);
		expect(kinds()).toEqual(["open"]);
	});
});
