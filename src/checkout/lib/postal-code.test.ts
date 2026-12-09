import { describe, expect, it } from "vitest";
import { explainPostalCodeRefusal, normalizePostalCode } from "./postal-code";

describe("normalizePostalCode", () => {
	it.each([
		// Each left side is a right code written another usual way, which Saleor's rules refused.
		["SK", "976-71", "976 71"],
		["SK", "SK-976 71", "976 71"],
		["SK", " 976  71 ", "976 71"],
		["CZ", "110-00", "110 00"],
		["CZ", "CZ 11000", "11000"],
		["HU", "H-1051", "1051"],
		["AT", "A-1010", "1010"],
		["AT", "AT 1010", "1010"],
		["PL", "00001", "00-001"],
		["PL", "00 001", "00-001"],
		["PL", "00–001", "00-001"],
		["PL", "PL-00-001", "00-001"],
		["DE", "D-10115", "10115"],
		["DE", "DE 10115", "10115"],
		["RO", "010 011", "010011"],
		["RO", "RO-010011", "010011"],
		["IT", "I-00118", "00118"],
		["FR", "F-75001", "75001"],
		["ES", "28 001", "28001"],
		["ES", "E-28001", "28001"],
		["US", "100011234", "10001-1234"],
		["CA", "v6b1a1", "V6B 1A1"],
		["CA", "V6B-1A1", "V6B 1A1"],
		["CA", "V6B  1A1", "V6B 1A1"],
	])("%s %j → %j", (country, typed, sent) => {
		expect(normalizePostalCode(typed, country)).toBe(sent);
	});

	it.each([
		// Already accepted codes go out unchanged; a wrong code stays wrong (no digit is ever added or dropped).
		["SK", "97671"],
		["SK", "976 71"],
		["FR", "75 001"],
		["US", "10001"],
		["US", "10001-1234"],
		["CA", "H9Z 6Y1"],
		["RO", "10011"],
		["IT", "118"],
		["DE", "1011"],
	])("%s %j stays as it is", (country, typed) => {
		expect(normalizePostalCode(typed, country)).toBe(typed);
	});

	it("leaves a country prefix alone where it is not that country's", () => {
		expect(normalizePostalCode("D-10115", "AT")).toBe("D-10115");
	});
});

describe("explainPostalCodeRefusal", () => {
	// Saleor's rules for Canada and British Columbia: the country's format, then the province's prefix.
	const britishColumbia = {
		matchers: ["^[ABCEGHJKLMNPRSTVXY]\\d[ABCEGHJ-NPRSTV-Z] ?\\d[ABCEGHJ-NPRSTV-Z]\\d$", "^V"],
		examples: ["H3Z 2Y7", "V8X 3X4", "T0L 1K0", "T0H 1A0", "K1A 0B1"],
	};

	it("tells a code of another province from a badly written one, with an example of the chosen province", () => {
		expect(explainPostalCodeRefusal("H9Z 6Y1", britishColumbia)).toEqual({
			kind: "wrongArea",
			example: "V8X 3X4",
		});
	});

	it("calls a code that is not in the country's format a format error, still with the province's example", () => {
		expect(explainPostalCodeRefusal("12345", britishColumbia)).toEqual({
			kind: "format",
			example: "V8X 3X4",
		});
	});

	it("gives no example from another province when none of Saleor's examples fits", () => {
		const milano = { matchers: ["^\\d{5}$", "^20"], examples: ["00144", "47037", "39049"] };
		expect(explainPostalCodeRefusal("00118", milano)).toEqual({ kind: "wrongArea", example: null });
	});

	it("shows no example of another province with a badly written code either", () => {
		// Manitoba has no example of its own in Saleor's rules: the country's first one is Québec's. Offering
		// "H3Z 2Y7" as the format to type in Manitoba is the hint this module replaces.
		const manitoba = { ...britishColumbia, matchers: [britishColumbia.matchers[0], "^R"] };
		expect(explainPostalCodeRefusal("R3C 4T", manitoba)).toEqual({ kind: "format", example: null });
		expect(explainPostalCodeRefusal("H9Z 6Y1", manitoba)).toEqual({ kind: "wrongArea", example: null });
	});

	it("reads a state's pattern as Saleor does, anchored at the start", () => {
		// Python's re.match anchors the whole alternation; unanchored, "34…" inside "12345" would pass as Florida.
		const florida = {
			matchers: ["^(\\d{5})(?:[ \\-](\\d{4}))?$", "^3[23]|34[1-9]"],
			examples: ["32000", "34999"],
		};
		expect(explainPostalCodeRefusal("12345", florida)).toEqual({ kind: "wrongArea", example: "32000" });
		const california = {
			matchers: ["^(\\d{5})(?:[ \\-](\\d{4}))?$", "^9[0-5]|96[01]"],
			examples: ["90000", "96199"],
		};
		// "10960" is New York's; unanchored, its "960" would pass as California's "96[01]".
		expect(explainPostalCodeRefusal("10960", california)).toEqual({ kind: "wrongArea", example: "90000" });
	});

	it("is a format error in a country without provinces", () => {
		const germany = { matchers: ["^\\d{5}$"], examples: ["26133", "53225"] };
		expect(explainPostalCodeRefusal("1011", germany)).toEqual({ kind: "format", example: "26133" });
	});
});
