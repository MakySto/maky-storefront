import { describe, expect, it } from "vitest";
import { parseLinkFragment } from "./link-fragment";

const TOKEN = "a".repeat(63) + "1";
const id = (text: string) => Buffer.from(text).toString("base64");

// Order lines as Saleor names them: the padding of base64 is none, `=` or `==`.
const LINES = [id("OrderLine:12345"), id("OrderLine:123456"), id("OrderLine:1234567"), id("OrderLine:1")];

/** What the mail template writes: the line goes through encodeURIComponent once. */
const link = (line: string, stars?: number) =>
	`#${TOKEN}.${encodeURIComponent(line)}${stars ? `.${stars}` : ""}`;

describe("parseLinkFragment: review links of the mail template", () => {
	it("covers the three kinds of padding", () => {
		expect(LINES.map((each) => each.match(/=*$/)![0].length).sort()).toEqual([0, 1, 1, 2]);
	});

	// The button and the five stars of each of four lines: 24 links, as the audit counted them.
	it.each(LINES.flatMap((line) => [undefined, 1, 2, 3, 4, 5].map((stars) => [line, stars] as const)))(
		"reads %s with stars %s as exactly that line and those stars",
		(line, stars) => {
			expect(parseLinkFragment(link(line, stars), "review")).toEqual({
				status: "ok",
				token: TOKEN,
				line,
				stars: stars ?? null,
			});
		},
	);

	it("reads a link with the line left unencoded, with and without padding", () => {
		for (const line of LINES)
			expect(parseLinkFragment(`${TOKEN}.${line}.3`, "review")).toMatchObject({
				status: "ok",
				line,
				stars: 3,
			});
	});

	it("reads the plain link of the whole purchase", () => {
		expect(parseLinkFragment(`#${TOKEN}`, "review")).toEqual({
			status: "ok",
			token: TOKEN,
			line: null,
			stars: null,
		});
	});

	it("decodes the line once and keeps a plus a plus", () => {
		const line = "ab+c/d_e-f==";
		expect(parseLinkFragment(link(line, 4), "review")).toMatchObject({ status: "ok", line });
	});
});

describe("parseLinkFragment: what is not a link", () => {
	it("says none for an empty fragment", () => {
		expect(parseLinkFragment("", "review")).toEqual({ status: "none" });
		expect(parseLinkFragment("#", "review")).toEqual({ status: "none" });
	});

	const cases: [string, string, string][] = [
		["a dot inside the line makes a fourth part", `#${TOKEN}.${LINES[0]}.3.x`, "parts"],
		["an empty line before the stars", `#${TOKEN}..3`, "line"],
		["an empty line", `#${TOKEN}.`, "line"],
		["empty stars", `#${link(LINES[0])}.`.slice(1), "stars"],
		["stars 0", link(LINES[0], 0).replace(/\.?$/, ".0"), "stars"],
		["stars 6", `${link(LINES[0])}.6`, "stars"],
		["stars 12", `${link(LINES[0])}.12`, "stars"],
		["stars written as a word", `${link(LINES[0])}.five`, "stars"],
		["a percent without two digits", `#${TOKEN}.abc%zz`, "encoding"],
		["a lone percent", `#${TOKEN}.abcd%`, "encoding"],
		[
			"an id encoded twice",
			`#${TOKEN}.${encodeURIComponent(encodeURIComponent(LINES[1]!))}`,
			"double-encoding",
		],
		["a space", `#${TOKEN}.abc%20def`, "line"],
		["a control character", `#${TOKEN}.abc%00def`, "line"],
		["a character that cannot be in an id", `#${TOKEN}.abc%C3%A9def`, "line"],
		["a token that is not 64 hex digits", `#${"a".repeat(63)}.${LINES[0]}`, "token"],
		["a token in capitals", `#${"A".repeat(64)}`, "token"],
		["a fragment that is too long", `#${TOKEN}.${"a".repeat(400)}`, "too-long"],
	];
	it.each(cases)("%s", (_name, fragment, reason) => {
		expect(parseLinkFragment(fragment, "review")).toEqual({ status: "invalid", reason });
	});

	it("is never a purchase it was not asked for: a link with a line is not a link of another purpose", () => {
		expect(parseLinkFragment(`#${TOKEN}.${LINES[0]}`, "question")).toEqual({
			status: "invalid",
			reason: "parts",
		});
		expect(parseLinkFragment(`#${TOKEN}`, "question")).toMatchObject({ status: "ok", token: TOKEN });
	});
});

describe("parseLinkFragment: unsubscribe", () => {
	it("takes the token of the contract, a uuid and a digest", () => {
		const token = `01900000-0000-7000-8000-000000000001.${"0".repeat(63)}1`;
		expect(parseLinkFragment(`#${token}`, "unsubscribe")).toEqual({
			status: "ok",
			token,
			line: null,
			stars: null,
		});
	});
	it("refuses a third part and anything outside the alphabet", () => {
		expect(parseLinkFragment("#a.b.c", "unsubscribe")).toMatchObject({ status: "invalid" });
		expect(parseLinkFragment("#a%20b", "unsubscribe")).toMatchObject({ status: "invalid" });
	});
});
