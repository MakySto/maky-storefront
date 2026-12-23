import { beforeEach, describe, expect, it, vi } from "vitest";

const { limited, marketWith, readAccountOrders, reviewsCommand } = vi.hoisted(() => ({
	limited: vi.fn(),
	marketWith: vi.fn(),
	readAccountOrders: vi.fn(),
	reviewsCommand: vi.fn(),
}));
vi.mock("../client", () => ({ reviewsCommand }));
vi.mock("../settings", () => ({ marketWith }));
vi.mock("../orders", async (original) => ({ ...(await original<object>()), readAccountOrders }));
vi.mock("../command", async (original) => ({ ...(await original<object>()), limited }));
const { answerAsBuyer } = await import("./questions");

const order = (number: string, variantId: string) => ({ number, lines: [{ variantId }] });
const page = (orders: object[], next: string | null) => ({
	status: "ok",
	actor: { type: "account", customerId: "c", orders },
	next,
});
const answer = { id: "q", variantId: "A", text: " Drží dobre. " };

describe("an answer of somebody who has the product", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		marketWith.mockResolvedValue({ slug: "sk", code: "SK" });
		limited.mockResolvedValue(null);
		reviewsCommand.mockResolvedValue({ status: "ok", value: { state: "waiting" } });
	});

	it("does not exist while the switch is off", async () => {
		marketWith.mockResolvedValue(null);
		expect(await answerAsBuyer("sk", answer)).toMatchObject({ ok: false, code: "CAPABILITY_OFF" });
		expect(marketWith).toHaveBeenCalledWith("sk", "community");
		expect(readAccountOrders).not.toHaveBeenCalled();
	});

	it("goes with the one purchase of that variant, however old it is", async () => {
		readAccountOrders
			.mockResolvedValueOnce(page([order("3", "B"), order("2", "C")], "more"))
			.mockResolvedValueOnce(page([order("1", "A")], null));
		expect(await answerAsBuyer("sk", answer)).toEqual({ ok: true, value: null });
		expect(readAccountOrders).toHaveBeenLastCalledWith(expect.anything(), { after: "more" });
		expect(reviewsCommand).toHaveBeenCalledExactlyOnceWith("questions/buyer-answer", {
			actor: { type: "account", customerId: "c", orders: [order("1", "A")] },
			id: "q",
			text: "Drží dobre.",
		});
	});

	it("is not sent by somebody who never bought it or is not signed in", async () => {
		readAccountOrders.mockResolvedValue(page([order("3", "B")], null));
		expect(await answerAsBuyer("sk", answer)).toMatchObject({ code: "CHOICE_NOT_ALLOWED" });
		readAccountOrders.mockResolvedValue({ status: "signed-out" });
		expect(await answerAsBuyer("sk", answer)).toMatchObject({ code: "SIGNED_OUT" });
		expect(reviewsCommand).not.toHaveBeenCalled();
	});
});
