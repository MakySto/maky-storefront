import { describe, expect, it } from "vitest";
import { heroSceneFor, isChainSeason } from "./hero-choice";

/** A market that sells exactly these category base slugs. */
const sells =
	(...slugs: string[]) =>
	(slug: string) =>
		slugs.includes(slug);

describe("isChainSeason", () => {
	// The test owns its clock: every date is handed in, none is read (CLAUDE.md §11).
	it.each([
		["2026-11-01T00:00:00Z", true],
		["2026-12-06T09:54:00Z", true],
		["2027-01-15T12:00:00Z", true],
		["2027-03-31T23:59:59Z", true],
		["2027-04-01T00:00:00Z", false],
		["2027-07-20T12:00:00Z", false],
		["2027-10-31T23:59:59Z", false],
	])("%s → %s", (iso, expected) => {
		expect(isChainSeason(new Date(iso))).toBe(expected);
	});
});

describe("heroSceneFor", () => {
	it("shows the roof box wherever the boxes are sold, in every season", () => {
		const slovakia = sells("stresne-boxy", "stresne-nosice", "snehove-retaze");
		expect(heroSceneFor(slovakia, true)).toBe("roofBox");
		expect(heroSceneFor(slovakia, false)).toBe("roofBox");
	});

	it("shows the car in the snow in the chain season everywhere else, the EU markets and the USA alike", () => {
		const germany = sells("stresne-nosice", "snehove-retaze");
		const unitedStates = sells("stresne-nosice", "autochladnicky");
		expect(heroSceneFor(germany, true)).toBe("winter");
		expect(heroSceneFor(unitedStates, true)).toBe("winter");
	});

	it("always shows a photograph: the roof box out of the season, as before 2026-12", () => {
		expect(heroSceneFor(sells("stresne-nosice", "snehove-retaze"), false)).toBe("roofBox");
		expect(heroSceneFor(sells("stresne-nosice"), false)).toBe("roofBox");
		expect(heroSceneFor(sells(), false)).toBe("roofBox");
	});
});
