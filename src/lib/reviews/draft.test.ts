import { describe, expect, it } from "vitest";
import { contentOf, EMPTY_DRAFT, hasMore, lengthOf, LIMITS, needsReceipt } from "./draft";

describe("what a form sends", () => {
	const byline = { signature: " Peter K. ", vehicle: "Škoda Octavia" };

	it("is nothing without stars and only what was filled in with them", () => {
		expect(contentOf({ ...EMPTY_DRAFT, text: "Dobré" }, byline, true)).toBeNull();
		expect(contentOf({ ...EMPTY_DRAFT, stars: 2, text: "  " }, null, true)).toEqual({
			stars: 2,
			text: null,
			signature: null,
			vehicle: null,
			answers: null,
			aspects: null,
			photos: null,
		});
	});

	it("keeps the car away from a rating it does not belong to", () => {
		const draft = { ...EMPTY_DRAFT, stars: 4, aspects: { delivery: 5 } };
		expect(contentOf(draft, byline, false)).toMatchObject({ signature: "Peter K.", vehicle: null });
		expect(contentOf(draft, byline, true)).toMatchObject({
			vehicle: "Škoda Octavia",
			aspects: { delivery: 5 },
		});
		expect(hasMore(draft)).toBe(false);
		expect(hasMore({ ...draft, text: "x" })).toBe(true);
	});
});

describe("the length of a text", () => {
	it("is counted as the CMS counts it, whole characters and not halves of an emoji", () => {
		expect(lengthOf("👍🏽 ľ")).toBe(4);
		expect(lengthOf("l\u030c")).toBe(1);
		expect(lengthOf(` ${"🚲".repeat(LIMITS.text)}\n`)).toBe(LIMITS.text);
	});
});

describe("the author's own word that the goods came", () => {
	const came = { deliveredAt: "2026-12-01T10:00:00Z" };
	const unknown = { deliveredAt: null };

	it("is asked for while no delivery is documented, also when only the shop is rated", () => {
		expect(needsReceipt(["product"], unknown, [unknown])).toBe(true);
		expect(needsReceipt(["shop"], null, [unknown, unknown])).toBe(true);
		expect(needsReceipt(["shop"], unknown, [unknown])).toBe(true);
	});

	it("goes by the line for the goods and by the whole order for the shop", () => {
		expect(needsReceipt(["shop"], unknown, [unknown, came])).toBe(false);
		expect(needsReceipt(["part", "shop"], unknown, [unknown, came])).toBe(true);
		expect(needsReceipt(["product", "part", "shop"], came, [came, unknown])).toBe(false);
		expect(needsReceipt([], null, [unknown])).toBe(false);
	});
});
