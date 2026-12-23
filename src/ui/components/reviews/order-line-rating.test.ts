import { describe, expect, it, vi } from "vitest";
import { type Purchase } from "@/lib/reviews/contract/types.generated";

vi.mock("@/lib/reviews/actor", () => ({ actorFor: vi.fn() }));
vi.mock("@/lib/reviews/own", () => ({ purchasesOf: vi.fn() }));
vi.mock("@/lib/reviews/settings", () => ({ marketWith: vi.fn() }));
const { rateableLine } = await import("./order-line-rating");

const line = (id: string, product: string | null, part: string | null) => ({
	id,
	product: { choice: product },
	part: { choice: part },
});
const purchase = {
	lines: [line("both", "p", "b"), line("bars", null, "b"), line("done", null, null)],
	shop: { choice: "s" },
} as unknown as Purchase;

describe("the link 'Ohodnotiť' beside a line of an order", () => {
	it("stands only where the CMS offers something of this very line", () => {
		expect(rateableLine(purchase, "both")).toBe(true);
		expect(rateableLine(purchase, "bars")).toBe(true);
		// The shop can still be rated, but that is not this line.
		expect(rateableLine(purchase, "done")).toBe(false);
		expect(rateableLine(purchase, "from another order")).toBe(false);
		expect(rateableLine(null, "both")).toBe(false);
	});
});
