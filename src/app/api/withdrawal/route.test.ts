import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
	loadWithdrawalOrderAction: vi.fn(async () => null),
	loadWithdrawalOrderChoicesAction: vi.fn(async () => ({ orders: [], next: null })),
}));
const service = vi.hoisted(() => ({
	prepareNotice: vi.fn(async () => ({ status: "failed" })),
	confirmNotice: vi.fn(async () => ({ status: "uncertain" })),
	recoverNotice: vi.fn(async () => ({ status: "missing" })),
	reviewedAddress: vi.fn((token: string) => (token.startsWith("sealed") ? `${token}@example.test` : null)),
}));
const sessions = vi.hoisted(() => ({
	readNoticeSession: vi.fn(async (): Promise<object | null> => ({ browser: "b" })),
	openNoticeSession: vi.fn(async () => ({ browser: "b" })),
}));
const cases = vi.hoisted(() => ({
	followCase: vi.fn(async (): Promise<object> => ({ status: "ok", cases: [] })),
	openCaseLink: vi.fn(async () => ({ status: "denied" })),
	requestCaseLink: vi.fn(async () => ({ status: "sent" })),
}));
vi.mock("@/lib/withdrawal/case/service", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/withdrawal/case/service")>()),
	...cases,
}));
vi.mock("@/app/[channel]/(main)/odstupenie-od-zmluvy/actions", () => actions);
vi.mock("@/lib/withdrawal/notice/service", () => service);
vi.mock("@/lib/withdrawal/notice/session", () => sessions);

import { POST } from "./route";

const origin = "https://shop.example";
let address = 0;
const own = () => ({
	host: "shop.example",
	origin,
	"sec-fetch-site": "same-origin",
	"content-type": "application/json",
	"x-maky-withdrawal": "1",
	// The limits are kept per address for the life of the process.
	"x-forwarded-for": `192.0.2.${address}`,
});
const send = (body: unknown, headers: Record<string, string> = own()) =>
	POST(
		new Request(`${origin}/api/withdrawal`, {
			method: "POST",
			headers,
			body: typeof body === "string" ? body : JSON.stringify(body),
		}),
	);
const calls = () =>
	[
		...Object.values(service).filter((mock) => mock !== service.reviewedAddress),
		...Object.values(actions),
		...Object.values(cases),
	].map((mock) => mock.mock.calls.length);
const nothing = [0, 0, 0, 0, 0, 0, 0, 0];

const draft = {
	contact: { name: "Jana Skúšobná", email: "jana@example.test", phone: "", note: "" },
	order: { kind: "manual", identification: "4821", rows: [] },
	scope: "wholeOrder",
	website: "",
};

beforeEach(() => {
	address++;
	vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.clearAllMocks());

describe("who may ask", () => {
	it.each([
		["another site", { "sec-fetch-site": "cross-site" }],
		["a sibling host", { "sec-fetch-site": "same-site" }],
		["another origin", { origin: "https://other.example" }],
		["an opaque origin", { origin: "null" }],
		["a plain form", { "x-maky-withdrawal": "" }],
	])("refuses %s and does nothing", async (_who, headers) => {
		const response = await send(
			{ channel: "sk-eur", ask: "confirm", token: "sealed" },
			{ ...own(), ...headers },
		);
		expect(response.status).toBe(403);
		expect(calls()).toEqual(nothing);
	});

	it.each([
		["a body that is not JSON", "{", {}],
		["another content type", "{}", { "content-type": "text/plain" }],
		[
			"an oversized body",
			JSON.stringify({ channel: "sk-eur", ask: "review", draft: "x".repeat(400_001) }),
			{},
		],
		["no market", { ask: "orders" }, {}],
		["an unknown request", { channel: "sk-eur", ask: "delete", reference: "a" }, {}],
		["a token that is not text", { channel: "sk-eur", ask: "confirm", token: { a: 1 } }, {}],
		["a reference that is not text", { channel: "sk-eur", ask: "complete", reference: 5 }, {}],
		["a status without a proof", { channel: "sk-eur", ask: "case", command: null }, {}],
		[
			"an answer it cannot read",
			{ channel: "sk-eur", ask: "case", proof: { kind: "link" }, command: { action: "accept" } },
			{},
		],
		["a link that is not text", { channel: "sk-eur", ask: "openCase", token: null }, {}],
		["a request for a link without an e-mail", { channel: "sk-eur", ask: "caseLink", number: "1" }, {}],
	])("refuses %s", async (_what, body, headers) => {
		expect((await send(body, { ...own(), ...headers })).status).toBe(400);
		expect(calls()).toEqual(nothing);
	});

	it.each(["cz-czk", "hu-huf", "unknown"])("does not exist on the market %s", async (channel) => {
		expect((await send({ channel, ask: "confirm", token: "sealed" })).status).toBe(404);
		expect(calls()).toEqual(nothing);
	});
});

describe("what it answers", () => {
	it("is never kept by a cache", async () => {
		const response = await send({ channel: "sk-eur", ask: "review", draft });
		expect(response.status).toBe(200);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(service.prepareNotice).toHaveBeenCalledExactlyOnceWith(draft, {
			browser: "b",
		});
	});

	it("does not confirm for a browser without its own key", async () => {
		sessions.readNoticeSession.mockResolvedValueOnce(null);
		const response = await send({ channel: "sk-eur", ask: "confirm", token: "sealed" });
		expect(await response.json()).toEqual({ status: "reviewAgain", reason: "expired" });
		expect(service.confirmNotice).not.toHaveBeenCalled();
	});

	it("asks about an attempt without creating one, and completes it only when told to", async () => {
		await send({ channel: "sk-eur", ask: "check", reference: "r" });
		await send({ channel: "sk-eur", ask: "complete", reference: "r" });
		expect(service.recoverNotice.mock.calls).toEqual([
			["r", "check", { browser: "b" }],
			["r", "complete", { browser: "b" }],
		]);
		expect(service.confirmNotice).not.toHaveBeenCalled();
	});

	it("stops the thirteenth confirmation from one address, and the seventh for one e-mail", async () => {
		const status = async (token: string) =>
			((await (await send({ channel: "sk-eur", ask: "confirm", token })).json()) as { status: string })
				.status;
		const forOne: string[] = [];
		for (let i = 0; i < 7; i++) forOne.push(await status("sealed-one"));
		expect(forOne).toEqual([...Array<string>(6).fill("uncertain"), "blocked"]);
		const others: string[] = [];
		for (let i = 0; i < 6; i++) others.push(await status(`sealed-other-${i}`));
		expect(others).toEqual([...Array<string>(5).fill("uncertain"), "blocked"]);
		expect(service.confirmNotice).toHaveBeenCalledTimes(11);
	});
});

describe("the status of an accepted notice", () => {
	const proof = { kind: "link" } as const;
	const command = {
		requestId: "7d0a4f0e-5a55-4f0c-9a0e-3c2c1f6b7a10",
		submissionNumber: "ODS-2026-004821",
		action: { type: "decideQuote", digest: "c".repeat(64), decision: "accepted" },
	} as const;
	const statuses = async (times: number, body: object) => {
		const all: string[] = [];
		for (let i = 0; i < times; i++) {
			const response = await send({ channel: "sk-eur", ...body });
			expect(response.headers.get("Cache-Control")).toBe("no-store");
			all.push(((await response.json()) as { status: string }).status);
		}
		return all;
	};

	it("passes on the proof and the answer, and nothing else", async () => {
		await send({ channel: "sk-eur", ask: "case", proof: { ...proof, token: "x" }, command: null });
		await send({ channel: "sk-eur", ask: "case", proof, command: { ...command, extra: 1 } });
		expect(cases.followCase.mock.calls).toEqual([
			["sk-eur", proof, null],
			["sk-eur", proof, command],
		]);
		expect(calls().slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
	});

	it("limits answers, opened links and requested links on their own", async () => {
		const answers = await statuses(21, { ask: "case", proof, command });
		expect(answers).toEqual([...Array<string>(20).fill("ok"), "blocked"]);
		const opened = await statuses(21, { ask: "openCase", token: "x" });
		expect(opened).toEqual([...Array<string>(20).fill("denied"), "blocked"]);
		const link = { ask: "caseLink", number: "ODS-2026-004821", email: "jana@example.test" };
		expect(await statuses(7, link)).toEqual([...Array<string>(6).fill("sent"), "blocked"]);
		expect(cases.requestCaseLink).toHaveBeenCalledTimes(6);
		// Looking at the status still works, and so does a new notice.
		expect(await statuses(1, { ask: "case", proof, command: null })).toEqual(["ok"]);
		expect(await statuses(1, { ask: "confirm", token: "sealed" })).toEqual(["uncertain"]);
	});
});
