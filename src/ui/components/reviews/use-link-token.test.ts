import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetTakenLinks, takeFromAddress } from "./use-link-token";

const TOKEN = "b".repeat(64);
const LINE = Buffer.from("OrderLine:123456").toString("base64"); // ends in "=="

/** A browser address that remembers what is written to it. */
function address(path: string, hash = "") {
	const replaced: string[] = [];
	const location = { pathname: path, search: "", hash };
	vi.stubGlobal("window", {
		location,
		history: {
			state: null,
			replaceState: (_state: unknown, _title: string, url: string) => {
				replaced.push(url);
				location.hash = "";
			},
		},
	});
	return { replaced, go: (to: string, h = "") => Object.assign(location, { pathname: to, hash: h }) };
}

beforeEach(forgetTakenLinks);
afterEach(() => vi.unstubAllGlobals());

describe("takeFromAddress", () => {
	it("reads the link, takes it out of the address and keeps it for this page", () => {
		const page = address("/sk/hodnotenie", `#${TOKEN}.${encodeURIComponent(LINE)}.5`);
		expect(takeFromAddress("review")).toMatchObject({ status: "ok", token: TOKEN, line: LINE, stars: 5 });
		expect(page.replaced).toEqual(["/sk/hodnotenie"]);
		// Reading again, now without a fragment, still gives the same link.
		expect(takeFromAddress("review")).toMatchObject({ status: "ok", line: LINE });
	});

	it("takes a link that cannot be read out of the address as well, and says so", () => {
		const page = address("/sk/hodnotenie", `#${TOKEN}.abc%zz`);
		expect(takeFromAddress("review")).toMatchObject({ status: "invalid", reason: "encoding" });
		expect(page.replaced).toEqual(["/sk/hodnotenie"]);
	});

	it("lets a new wrong link replace an earlier good one instead of reading as it", () => {
		const page = address("/sk/hodnotenie", `#${TOKEN}.${encodeURIComponent(LINE)}`);
		expect(takeFromAddress("review")).toMatchObject({ status: "ok" });
		page.go("/sk/hodnotenie", `#${TOKEN}.${encodeURIComponent(LINE)}.9`);
		expect(takeFromAddress("review")).toMatchObject({ status: "invalid", reason: "stars" });
	});

	it("does not hand a link of one page to another", () => {
		const page = address("/sk/hodnotenie", `#${TOKEN}`);
		expect(takeFromAddress("review")).toMatchObject({ status: "ok" });
		page.go("/sk/otazka");
		expect(takeFromAddress("question")).toBeNull();
	});

	it("is null without a fragment", () => {
		address("/sk/hodnotenie");
		expect(takeFromAddress("review")).toBeNull();
	});
});
