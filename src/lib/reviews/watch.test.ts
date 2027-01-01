import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	cmsRevision: vi.fn(),
	readPublicChanges: vi.fn(),
	readPublicSettings: vi.fn(),
	reviewsCommand: vi.fn(),
	loadFitmentDataset: vi.fn(),
	fitIn: vi.fn(),
	revalidateTag: vi.fn(),
}));
vi.mock("./client", () => mocks);
vi.mock("@/lib/fitment/provider", () => ({ loadFitmentDataset: mocks.loadFitmentDataset }));
vi.mock("./fit-basis", () => ({ fitIn: mocks.fitIn }));
vi.mock("next/cache", () => ({ revalidateTag: mocks.revalidateTag }));
const { compareBases, forgetWatch, whatChanged } = await import("./watch");
const { lookOnce } = await import("./watch-timer");
const { POST } = await import("@/app/api/internal/reviews-watch/route");
const { INTERNAL_TOKEN_HEADER, internalLoopbackToken } = await import("@/lib/internal-token");

const ALL = ["cms:reviews", "cms:global:review-settings"];
const subject = "variant:VmFyOjE=";
const place = (index: number) => `01900000-0000-7000-8000-000000000001.${index}`;
const changes = (index: number, over: object = {}) => ({
	status: "ok",
	value: { cursor: place(index), more: false, questions: [], state: "ok", subjects: [], ...over },
});
const settings = (reading: boolean) => ({ status: "ok", value: { capabilities: { reading } } });
const look = async () => {
	const { tags, remember } = await whatChanged();
	remember();
	return [...tags];
};

beforeEach(() => {
	vi.resetAllMocks();
	forgetWatch();
	vi.stubEnv("MAKY_REVIEWS_MARKETS", "sk");
	mocks.cmsRevision.mockResolvedValue("1.2");
	mocks.readPublicSettings.mockResolvedValue(settings(true));
	mocks.readPublicChanges.mockResolvedValue(changes(1));
});

describe("what has changed since the last look", () => {
	it("is everything for a process that has just started, then only what the CMS names", async () => {
		expect((await look()).sort()).toEqual([...ALL].sort());
		expect(await look()).toEqual([]);
		mocks.readPublicChanges.mockResolvedValue(changes(2, { subjects: [subject] }));
		expect(await look()).toEqual([`cms:reviews:SK:${subject}`, "cms:reviews:SK:rated"]);
		expect(mocks.readPublicChanges).toHaveBeenLastCalledWith("SK", place(1));
	});

	it("is everything after a database was put back", async () => {
		await look();
		mocks.readPublicChanges.mockResolvedValue(changes(9, { state: "reset" }));
		expect((await look()).sort()).toEqual([...ALL].sort());
	});

	it("is read to its end at once", async () => {
		await look();
		mocks.readPublicChanges
			.mockResolvedValueOnce(changes(2, { more: true, subjects: [subject] }))
			.mockResolvedValueOnce(changes(3, { questions: ["variant:VmFyOjI="] }));
		expect(await look()).toContain("cms:reviews:SK:variant:VmFyOjI=");
		await look();
		expect(mocks.readPublicChanges).toHaveBeenLastCalledWith("SK", place(3));
	});

	it("is asked for again from the same place when the CMS was down or nobody dropped it", async () => {
		await look();
		mocks.readPublicChanges.mockResolvedValueOnce({ status: "unavailable" });
		expect(await look()).toEqual([]);
		mocks.readPublicChanges.mockResolvedValue(changes(2, { subjects: [subject] }));
		await whatChanged();
		await whatChanged();
		expect(mocks.readPublicChanges).toHaveBeenLastCalledWith("SK", place(1));
	});

	it("includes a switch whose event got lost", async () => {
		await look();
		mocks.readPublicSettings.mockResolvedValue(settings(false));
		expect(await look()).toEqual(["cms:global:review-settings"]);
	});

	it("asks an older CMS for its switches alone, and nobody where ratings are off", async () => {
		mocks.cmsRevision.mockResolvedValue("1.1");
		expect(await look()).toEqual(["cms:global:review-settings"]);
		expect(mocks.readPublicChanges).not.toHaveBeenCalled();
		mocks.readPublicSettings.mockClear();
		vi.stubEnv("MAKY_REVIEWS_MARKETS", "");
		expect(await look()).toEqual([]);
		expect(await compareBases()).toBe(0);
		expect(mocks.readPublicSettings).not.toHaveBeenCalled();
	});
});

describe("answers about fit nobody is looking at", () => {
	const base = (variantId: string, basisVersion = "fit-1") => ({ basisVersion, productId: "P", variantId });
	const reported = () =>
		mocks.reviewsCommand.mock.calls
			.filter(([name]) => name === "questions/basis-changed")
			.map(([, body]) => body);
	const serve = (...pages: object[][]) =>
		mocks.reviewsCommand.mockImplementation(async (name: string, body: { cursor?: string | null }) => {
			if (name !== "questions/bases") return { status: "ok", value: {} };
			const index = Number(body.cursor ?? 0);
			return {
				status: "ok",
				value: { items: pages[index], next: index + 1 < pages.length ? String(index + 1) : null },
			};
		});
	beforeEach(() => {
		mocks.loadFitmentDataset.mockResolvedValue({ dataset: { datasetVersion: "1" } });
		mocks.fitIn.mockImplementation((_data: unknown, { variantId }: { variantId: string }) =>
			variantId === "gone"
				? { state: "none" }
				: variantId === "unreadable"
					? { state: "unavailable" }
					: { state: "rows", version: variantId === "moved" ? "fit-2" : "fit-1" },
		);
	});

	it("are reported when their rows changed or are gone, from every page, and only then", async () => {
		serve([base("same"), base("moved")], [base("gone"), base("unreadable")]);
		expect(await compareBases(0)).toBe(2);
		expect(reported()).toEqual([
			{ basisVersion: "fit-2", variantId: "moved" },
			{ basisVersion: null, variantId: "gone" },
		]);
	});

	it("are compared every ten minutes, and at once when CFM has published other data", async () => {
		serve([base("same")]);
		const asked = () => mocks.reviewsCommand.mock.calls.length;
		await compareBases(0);
		await compareBases(60_000);
		expect(asked()).toBe(1);
		mocks.loadFitmentDataset.mockResolvedValue({ dataset: { datasetVersion: "2" } });
		await compareBases(120_000);
		expect(asked()).toBe(2);
		await compareBases(120_000 + 10 * 60_000);
		expect(asked()).toBe(3);
	});

	it("are left alone while the data cannot be read", async () => {
		mocks.loadFitmentDataset.mockResolvedValue({ dataset: null });
		expect(await compareBases(0)).toBe(0);
		expect(mocks.reviewsCommand).not.toHaveBeenCalled();
	});
});

describe("the look itself", () => {
	const request = (token: string) =>
		new Request("http://127.0.0.1:3000/api/internal/reviews-watch", {
			method: "POST",
			headers: { [INTERNAL_TOKEN_HEADER]: token },
		}) as never;

	it("is this process's own and drops the copies at once", async () => {
		vi.spyOn(console, "log").mockImplementation(() => {});
		mocks.loadFitmentDataset.mockResolvedValue({ dataset: null });
		expect((await POST(request("0".repeat(64)))).status).toBe(404);
		expect(mocks.readPublicSettings).not.toHaveBeenCalled();
		const answer = await POST(request(internalLoopbackToken()));
		expect(await answer.json()).toEqual({ dropped: 2, outdated: 0 });
		for (const tag of ALL) expect(mocks.revalidateTag).toHaveBeenCalledWith(tag, { expire: 0 });
	});

	it("goes over loopback with the token, and nowhere while ratings are off", async () => {
		const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response("{}"));
		expect(await lookOnce("3000", fetchImpl as typeof fetch)).toBe("ok");
		expect(fetchImpl.mock.calls[0]![0]).toBe("http://127.0.0.1:3000/api/internal/reviews-watch");
		expect(await lookOnce("", fetchImpl as typeof fetch)).toBe("no-port");
		vi.stubEnv("MAKY_REVIEWS_MARKETS", "");
		expect(await lookOnce("3000", fetchImpl as typeof fetch)).toBe("off");
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});
});
