import { describe, expect, it } from "vitest";
import { contentOf, EMPTY_DRAFT, hasMore } from "./draft";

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
