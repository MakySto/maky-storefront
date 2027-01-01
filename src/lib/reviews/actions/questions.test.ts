import { beforeEach, describe, expect, it, vi } from "vitest";
import { failure } from "../result";

const { accountAlone, allowed, limited, readAccountOrders, readGuestSession, reviewsCommand } = vi.hoisted(
	() => ({
		accountAlone: vi.fn(),
		allowed: vi.fn(),
		limited: vi.fn(),
		readAccountOrders: vi.fn(),
		readGuestSession: vi.fn(),
		reviewsCommand: vi.fn(),
	}),
);
vi.mock("../client", () => ({ cmsRevision: async () => "1.2", reviewsCommand }));
vi.mock("../settings", () => ({ allowed }));
vi.mock("../actor", () => ({ accountAlone }));
vi.mock("../guest", () => ({ readGuestSession, visitorId: vi.fn() }));
vi.mock("../orders", async (original) => ({ ...(await original<object>()), readAccountOrders }));
vi.mock("../command", async (original) => ({ ...(await original<object>()), limited }));
const { acceptQuestionWording, answerAsBuyer, currentQuestions, followUpQuestion, withdrawQuestion } =
	await import("./questions");

const order = (number: string, variantId: string) => ({ number, lines: [{ variantId }] });
const page = (orders: object[], next: string | null) => ({
	status: "ok",
	actor: { type: "account", customerId: "c", orders },
	next,
});
const answer = { id: "q", variantId: "A", text: " Drží dobre. " };
const refused = { status: "rejected", code: "CHOICE_NOT_ALLOWED", field: null, retryAfterSeconds: null };

beforeEach(() => {
	vi.resetAllMocks();
	allowed.mockResolvedValue({ ok: true, value: { slug: "sk", code: "SK" } });
	accountAlone.mockResolvedValue({ ok: true, value: { type: "account", customerId: "c", orders: [] } });
	readGuestSession.mockResolvedValue("session");
	limited.mockResolvedValue(null);
	reviewsCommand.mockResolvedValue({ status: "ok", value: { state: "waiting", questions: [] } });
});

describe("an answer of somebody who has the product", () => {
	it("does not exist while the switch is off", async () => {
		allowed.mockResolvedValue(failure("CAPABILITY_OFF"));
		expect(await answerAsBuyer("sk", answer)).toMatchObject({ ok: false, code: "CAPABILITY_OFF" });
		expect(allowed).toHaveBeenCalledWith("sk", "questions", "community");
		expect(readAccountOrders).not.toHaveBeenCalled();
	});

	it("goes with the purchase of that variant, however old it is", async () => {
		// The 301st order: twenty on a page, the wanted one alone on the sixteenth.
		for (let index = 0; index < 15; index += 1)
			readAccountOrders.mockResolvedValueOnce(page([order(`${400 - index}`, "B")], `after-${index}`));
		readAccountOrders.mockResolvedValueOnce(page([order("1", "A")], null));
		expect(await answerAsBuyer("sk", answer)).toEqual({ ok: true, value: null });
		expect(readAccountOrders).toHaveBeenCalledTimes(16);
		expect(readAccountOrders).toHaveBeenLastCalledWith(expect.anything(), { after: "after-14" });
		expect(reviewsCommand).toHaveBeenCalledExactlyOnceWith("questions/buyer-answer", {
			actor: { type: "account", customerId: "c", orders: [order("1", "A")] },
			id: "q",
			text: "Drží dobre.",
		});
	});

	it("does not stop at a cancelled order of the same thing", async () => {
		readAccountOrders
			.mockResolvedValueOnce(page([order("9", "A")], "more"))
			.mockResolvedValueOnce(page([order("2", "A")], null));
		reviewsCommand.mockResolvedValueOnce(refused);
		expect(await answerAsBuyer("sk", answer)).toEqual({ ok: true, value: null });
		expect(reviewsCommand).toHaveBeenCalledTimes(2);
	});

	it("asks Saleor for one page at a time", async () => {
		let running = 0;
		let most = 0;
		readAccountOrders.mockImplementation(async (_market, { after }: { after?: string }) => {
			most = Math.max(most, (running += 1));
			await new Promise((resolve) => setTimeout(resolve, 1));
			running -= 1;
			return page([order("3", "B")], after === "5" ? null : String(Number(after ?? 0) + 1));
		});
		expect(await answerAsBuyer("sk", answer)).toMatchObject({ code: "CHOICE_NOT_ALLOWED" });
		expect(readAccountOrders).toHaveBeenCalledTimes(6);
		expect(most).toBe(1);
	});

	it("is not sent by somebody who never bought it or is not signed in", async () => {
		readAccountOrders.mockResolvedValue(page([order("3", "B")], null));
		expect(await answerAsBuyer("sk", answer)).toMatchObject({ code: "CHOICE_NOT_ALLOWED" });
		readAccountOrders.mockResolvedValue({ status: "signed-out" });
		expect(await answerAsBuyer("sk", answer)).toMatchObject({ code: "SIGNED_OUT" });
		expect(reviewsCommand).not.toHaveBeenCalled();
	});

	it("never says 'you did not buy it' about orders nobody finished reading", async () => {
		readAccountOrders.mockResolvedValue(page([order("3", "B")], "always-more"));
		expect(await answerAsBuyer("sk", answer)).toMatchObject({ code: "ORDERS_UNAVAILABLE" });
	});
});

describe("the author's own question", () => {
	it("agrees to the wording that stood on the screen and to no other", async () => {
		await acceptQuestionWording("sk", "guest", { id: "q", proposalRevision: 3 });
		expect(reviewsCommand).toHaveBeenCalledExactlyOnceWith("questions/accept-proposal", {
			actor: { type: "session", session: "session" },
			id: "q",
			mayPublish: true,
			proposalRevision: 3,
		});
		reviewsCommand.mockResolvedValue({ ...refused, code: "VERSION_CONFLICT" });
		expect(await acceptQuestionWording("sk", "guest", { id: "q", proposalRevision: 3 })).toMatchObject({
			ok: false,
			code: "VERSION_CONFLICT",
		});
	});

	it("is not agreed to without knowing which wording it was", async () => {
		for (const proposalRevision of [undefined, null, 0, 1.5, "2"]) {
			expect(
				await acceptQuestionWording("sk", "guest", { id: "q", proposalRevision } as unknown as {
					id: string;
					proposalRevision: number;
				}),
			).toMatchObject({ code: "INVALID_REQUEST" });
		}
		expect(reviewsCommand).not.toHaveBeenCalled();
	});

	it("can be read, added to and taken back with everything switched off, but not given to the public", async () => {
		allowed.mockResolvedValue(failure("CAPABILITY_OFF"));
		expect(await currentQuestions("sk", "guest")).toMatchObject({ ok: true });
		expect(await withdrawQuestion("sk", "guest", "q")).toMatchObject({ ok: true });
		expect(await followUpQuestion("sk", "guest", { id: "q", mayPublish: false })).toMatchObject({ ok: true });
		expect(await followUpQuestion("sk", "guest", { id: "q", text: "Ešte niečo" })).toMatchObject({
			ok: true,
		});
		expect(reviewsCommand).toHaveBeenCalledTimes(4);
		expect(await followUpQuestion("sk", "guest", { id: "q", mayPublish: true })).toMatchObject({
			code: "CAPABILITY_OFF",
		});
		expect(await acceptQuestionWording("sk", "guest", { id: "q", proposalRevision: 1 })).toMatchObject({
			code: "CAPABILITY_OFF",
		});
		expect(reviewsCommand).toHaveBeenCalledTimes(4);
	});
});
