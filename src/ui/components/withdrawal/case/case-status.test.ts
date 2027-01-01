import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { accessAfter, SwitchedOff } from "./case-status";

describe("what a link from an e-mail opens", () => {
	it("opens the case, also for a customer who came without a link", () => {
		expect(accessAfter({ status: "ok", cases: [] })).toBe("open");
		expect(accessAfter(null)).toBe("open");
	});

	it("asks for a new link only when the key was refused", () => {
		expect(accessAfter({ status: "denied" })).toBe("refused");
	});

	it.each([
		{ status: "off" },
		{ status: "unavailable" },
		{ status: "blocked", retryAfterSeconds: 60 },
	] as const)("keeps a good link when the answer is $status", (answer) => {
		expect(accessAfter(answer)).toEqual(answer);
	});

	it("says that the notice still holds when the status is switched off", () => {
		const html = renderToStaticMarkup(
			createElement(SwitchedOff, {
				contact: { email: "info@example.test", postalAddress: "Testovacia 1" },
				noticeHref: "/sk/odstupenie-od-zmluvy",
			}),
		);
		expect(html).toContain("Prijaté oznámenia platia ďalej");
	});
});
