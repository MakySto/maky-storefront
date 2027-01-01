import { describe, expect, it } from "vitest";
import vectors from "./contract/reviews-v1/vectors/mail-links.json";
import { parseLinkFragment } from "./link-fragment";

const TOKEN = "a".repeat(63) + "1";
const id = (text: string) => Buffer.from(text).toString("base64");

const readAs = (reads: { token: string; lineId: string | null; stars: number | null } | null) =>
	reads && { status: "ok", token: reads.token, line: reads.lineId, stars: reads.stars };

describe("the links the CMS writes into its letters", () => {
	it("covers the button and five stars of several purchases, with every padding of base64", () => {
		expect(vectors.links).toHaveLength(25);
		const lines = new Set(vectors.links.flatMap(({ reads }) => reads.lineId ?? []));
		expect([...lines].map((line) => line.match(/=*$/)![0].length)).toEqual(expect.arrayContaining([0, 1, 2]));
	});

	it.each(vectors.links)("$name", ({ url, reads }) => {
		expect(parseLinkFragment(new URL(url).hash, "review")).toEqual(readAs(reads));
	});

	it.each(vectors.fragments)("nobody has written: $name", ({ fragment, reads }) => {
		const read = parseLinkFragment(fragment, "review");
		if (reads) expect(read).toEqual(readAs(reads));
		else expect(read.status).toBe(fragment ? "invalid" : "none");
	});
});

describe("parseLinkFragment", () => {
	it("reads a link with the line left unencoded and keeps a plus a plus", () => {
		for (const line of [id("OrderLine:12345"), id("OrderLine:1"), "ab+c/d_e-f=="]) {
			expect(parseLinkFragment(`${TOKEN}.${line}.3`, "review")).toMatchObject({ line, stars: 3 });
			expect(parseLinkFragment(`#${TOKEN}.${encodeURIComponent(line)}`, "review")).toMatchObject({ line });
		}
	});

	it("opens the whole purchase when what stands behind the token is not an id", () => {
		for (const line of ["abc%20def", "abc%00def", "abc%C3%A9def", "a".repeat(400)])
			expect(parseLinkFragment(`#${TOKEN}.${line}.3`, "review")).toEqual({
				status: "ok",
				token: TOKEN,
				line: null,
				stars: null,
			});
	});

	it("reads nothing out of a fragment without end", () => {
		expect(parseLinkFragment(`#${TOKEN}.${"a".repeat(5_000)}`, "review")).toEqual({ status: "invalid" });
	});

	it("takes only the token of a link to a question", () => {
		for (const more of ["", `.${id("OrderLine:1")}.5`])
			expect(parseLinkFragment(`#${TOKEN}${more}`, "question")).toEqual({
				status: "ok",
				token: TOKEN,
				line: null,
				stars: null,
			});
	});

	it("takes the token of the contract for leaving the list, a uuid and a digest", () => {
		const token = `01900000-0000-7000-8000-000000000001.${"0".repeat(63)}1`;
		expect(parseLinkFragment(`#${token}`, "unsubscribe")).toMatchObject({ status: "ok", token });
		for (const wrong of ["#a.b.c", "#a%20b"])
			expect(parseLinkFragment(wrong, "unsubscribe")).toEqual({ status: "invalid" });
	});
});
