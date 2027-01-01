import { beforeEach, describe, expect, it, vi } from "vitest";

const { actorFor, authorFor, limited, off, reviewsCommand } = vi.hoisted(() => ({
	actorFor: vi.fn(),
	authorFor: vi.fn(),
	limited: vi.fn(),
	off: new Set<string>(),
	reviewsCommand: vi.fn(),
}));
vi.mock("@/lib/reviews/actor", () => ({ actorFor, authorFor }));
vi.mock("@/lib/reviews/client", () => ({ reviewsCommand }));
vi.mock("@/lib/reviews/settings", async () => {
	const { done, failure } = await import("@/lib/reviews/result");
	const { reviewsMarket } = await import("@/lib/reviews/markets");
	return {
		allowed: async (channel: string, ...needs: string[]) =>
			needs.some((need) => off.has(need)) ? failure("CAPABILITY_OFF") : done(reviewsMarket(channel)!),
	};
});
vi.mock("@/lib/reviews/command", async (original) => ({ ...(await original<object>()), limited }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
const { POST } = await import("./route");

const send = async (fields: Record<string, string | Blob>, headers: Record<string, string> = {}) => {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.append(name, value);
	const request = new Request("http://localhost/sk/hodnotenie/fotka", {
		method: "POST",
		body,
		headers: { origin: "https://maky.store", "x-forwarded-host": "maky.store", ...headers },
	});
	const response = await POST(request, { params: Promise.resolve({ channel: "sk" }) });
	return {
		status: response.status,
		body: response.status === 200 ? ((await response.json()) as Record<string, unknown>) : {},
	};
};
const photo = new Blob(["picture"], { type: "image/jpeg" });

describe("sending a photo", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		off.clear();
		vi.stubEnv("MAKY_REVIEWS_MARKETS", "sk");
		limited.mockResolvedValue(null);
		actorFor.mockResolvedValue({ ok: true, value: { type: "session", session: "s" } });
		reviewsCommand.mockResolvedValue({ status: "ok", value: { photo: { id: "p", preview: "data:" } } });
	});

	it("takes it from our own page only", async () => {
		const own = { photo, rights: "yes", choice: "c" };
		expect((await send(own, { origin: "https://evil.test" })).status).toBe(403);
		expect((await send(own, { origin: "null" })).status).toBe(403);
		expect(reviewsCommand).not.toHaveBeenCalled();
		expect((await send(own)).body).toEqual({ ok: true, value: { id: "p", preview: "data:" } });
	});

	it("does not send it on without the rights, for two things at once, or when it is too large", async () => {
		const refused = async (fields: Record<string, string | Blob>) => (await send(fields)).body.code;
		expect(await refused({ photo, choice: "c" })).toBe("INVALID_REQUEST");
		expect(await refused({ photo, rights: "yes" })).toBe("INVALID_REQUEST");
		const id = "0190a0c1-6367-71ba-a637-bfae34b29548";
		expect(await refused({ photo, rights: "yes", choice: "c", id })).toBe("INVALID_REQUEST");
		const large = new Blob([new Uint8Array(8 * 1024 * 1024 + 1)]);
		expect(await refused({ photo: large, rights: "yes", choice: "c" })).toBe("TOO_LARGE");
		expect(reviewsCommand).not.toHaveBeenCalled();
	});

	it("proves the purchase for a new rating and the author for a given one", async () => {
		await send({ photo, rights: "yes", choice: "c", order: "7201" });
		expect(actorFor).toHaveBeenCalledWith(expect.anything(), { as: "account", order: "7201" });
		authorFor.mockResolvedValue({ ok: false, code: "SESSION_ENDED", field: null, minutes: null });
		const id = "0190a0c1-6367-71ba-a637-bfae34b29548";
		expect((await send({ photo, rights: "yes", id })).body.code).toBe("SESSION_ENDED");
		expect(authorFor).toHaveBeenCalledWith({ as: "guest" });
	});

	it("stops with the switch of the rating it belongs to", async () => {
		const id = "0190a0c1-6367-71ba-a637-bfae34b29548";
		authorFor.mockResolvedValue({ ok: true, value: { type: "session", session: "s" } });
		const codes = async () => [
			(await send({ photo, rights: "yes", choice: "c" })).body.code,
			(await send({ photo, rights: "yes", choice: "c", order: "7201" })).body.code,
			(await send({ photo, rights: "yes", id })).body.code,
		];
		const no = "CAPABILITY_OFF";
		expect(await codes()).toEqual([undefined, undefined, undefined]);
		off.add("guests");
		expect(await codes()).toEqual([no, undefined, undefined]);
		off.add("submissions");
		expect(await codes()).toEqual([no, no, undefined]);
		off.clear();
		off.add("editing");
		expect(await codes()).toEqual([undefined, undefined, no]);
	});
});
