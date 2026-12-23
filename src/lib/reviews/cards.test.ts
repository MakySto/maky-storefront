import { beforeEach, describe, expect, it, vi } from "vitest";
import { type ProductCardData } from "@/ui/components/plp/product-card";
import { reviewsCopy } from "./copy";

const { cardNumbersOf, marketWith } = vi.hoisted(() => ({ cardNumbersOf: vi.fn(), marketWith: vi.fn() }));
vi.mock("./numbers", () => ({ cardNumbersOf }));
vi.mock("./settings", () => ({ marketWith }));
const { withRatings } = await import("./cards");

const card = (id: string, variantId: string | null) =>
	({ id, variantId, rating: undefined }) as unknown as ProductCardData;
const cards = [card("a", "VmFyOjE="), card("b", "VmFyOjI="), card("choice", null)];

describe("stars on the cards of a list", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		marketWith.mockResolvedValue({ code: "SK", copy: reviewsCopy("sk-SK") });
	});

	it("stand only on the exact variant that has votes, from one request for the whole list", async () => {
		cardNumbersOf.mockResolvedValue({ "variant:VmFyOjE=": { stars1to5: [0, 0, 1, 1, 2] } });
		const [a, b, choice] = await withRatings("sk", cards);
		expect(a!.rating).toEqual({ mean: "4,3", count: 4, label: "4,3 z 5, 4 hodnotenia" });
		expect(b).toBe(cards[1]);
		expect(choice).toBe(cards[2]);
		expect(cardNumbersOf).toHaveBeenCalledTimes(1);
		expect(cardNumbersOf).toHaveBeenCalledWith("SK", ["variant:VmFyOjE=", "variant:VmFyOjI="]);
	});

	it("are left out when they are off, broken or late, and the list never waits for them", async () => {
		marketWith.mockResolvedValueOnce(null);
		expect(await withRatings("sk", cards)).toEqual(cards);
		expect(marketWith).toHaveBeenCalledWith("sk", "cards");
		expect(cardNumbersOf).not.toHaveBeenCalled();
		cardNumbersOf.mockRejectedValueOnce(new Error("down"));
		expect(await withRatings("sk", cards)).toEqual(cards);
		cardNumbersOf.mockReturnValueOnce(new Promise(() => {}));
		const start = performance.now();
		expect(await withRatings("sk", cards)).toEqual(cards);
		expect(performance.now() - start).toBeLessThan(1_500);
	});
});
