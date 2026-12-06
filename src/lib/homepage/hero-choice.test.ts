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

	it("shows the car in the snow in the chain season where the chains are sold and the boxes are not", () => {
		const germany = sells("stresne-nosice", "snehove-retaze");
		expect(heroSceneFor(germany, true)).toBe("winter");
		expect(heroSceneFor(germany, false)).toBe("roofRack");
	});

	it("never shows chains in a market that does not sell them", () => {
		const unitedStates = sells("stresne-nosice", "autochladnicky");
		expect(heroSceneFor(unitedStates, true)).toBe("roofRack");
	});

	it("shows no photo when the market sells none of the pictured products", () => {
		expect(heroSceneFor(sells("autochladnicky"), true)).toBeNull();
		expect(heroSceneFor(sells(), false)).toBeNull();
	});
});
