import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type WithdrawalCase } from "@/lib/withdrawal/case/case";
import { CaseCard } from "./case-card";
import { AMOUNT_UNKNOWN } from "./case-text";

const FIXTURES = join(process.cwd(), "src/lib/forms/__fixtures__/withdrawal-case-v1/fixtures");
const published = (name: string) =>
	(JSON.parse(readFileSync(join(FIXTURES, `${name}.200.json`), "utf8")) as { cases: [WithdrawalCase] })
		.cases[0];

const render = (item: WithdrawalCase): string =>
	renderToStaticMarkup(
		createElement(CaseCard, {
			item,
			contact: { email: "info@example.test", postalAddress: "Testovacia 1" },
			busy: false,
			problem: null,
			onAct: () => {},
		}),
	);

const quoted = published("quoted");
const withPickup = (
	pickup: Partial<WithdrawalCase["pickup"]>,
	next: WithdrawalCase["next"] = "sendGoods",
) => ({
	...quoted,
	next,
	pickup: { ...quoted.pickup, ...pickup },
});
const CONSENT = "Súhlasím so zvozom za 24,00\u00a0€ s povinnosťou platby";
const BOOKED = "Zvoz je objednaný";

describe("what a case says", () => {
	it("shows the exact offer and asks for a consent with the price and the duty to pay", () => {
		const html = render(quoted);
		expect(html).toContain("Cena: 24,00 € s DPH.");
		expect(html).toContain(CONSENT);
		expect(html).toContain("Odmietnuť ponuku");
		// Nothing is agreed to beforehand and nothing is chosen for the customer.
		expect(html).not.toMatch(/type="(checkbox|radio)"/);
		expect(html).not.toContain(BOOKED);
		expect(html).toContain("Pošlem vlastným dopravcom");
	});

	it.each([
		["none", { state: "none", quote: null }],
		["requested", { state: "requested", quote: null }],
		["expired", { state: "expired" }],
		["declined", { state: "declined" }],
	] as const)("offers no consent when the pickup is %s", (_state, pickup) => {
		const html = render(withPickup(pickup));
		expect(html).not.toContain("Súhlasím");
		expect(html).not.toContain(BOOKED);
		expect(html).toContain("Pošlem vlastným dopravcom");
	});

	it("says after a consent that nothing is booked yet, and offers no second pickup", () => {
		const html = render(
			withPickup(
				{ state: "accepted", quote: { ...quoted.pickup.quote!, decidedAt: "2026-12-23T11:30:00.000Z" } },
				"waitForBooking",
			),
		);
		expect(html).toContain("So zvozom ste súhlasili");
		expect(html).toContain("Zvoz ešte nie je objednaný");
		expect(html).not.toContain(BOOKED);
		expect(html).not.toContain("Požiadať o cenu zvozu");
	});

	it("names the carrier, its number and the day of a booked pickup", () => {
		const html = render(published("booked"));
		for (const text of [BOOKED, "Testovací dopravca", "TEST-1", "29. decembra 2026"]) {
			expect(html).toContain(text);
		}
	});

	it("asks for a pickup only while the shop takes the question", () => {
		const ask = "Požiadať o cenu zvozu";
		expect(render(withPickup({ state: "none", quote: null, open: true }))).toContain(ask);
		expect(render(withPickup({ state: "none", quote: null, open: false }))).not.toContain(ask);
	});

	it("does not call an unknown sum zero, and a payment returned only with its proof", () => {
		const waiting = render(quoted);
		expect(waiting).toContain(AMOUNT_UNKNOWN);
		expect(waiting).not.toMatch(/(^|\D)0,00/);
		const refunded = published("refunded");
		const done = render(refunded);
		expect(done).toContain("Platbu sme vrátili");
		expect(done).toContain("499,00\u00a0€");
		expect(done).toContain("4. januára 2027");
		expect(render({ ...refunded, payments: [] })).not.toContain("Platbu sme vrátili");
	});

	it("counts received pieces, and leaves out a total nobody stated", () => {
		const lines = [
			{ name: "Snehové reťaze", quantity: 2, received: 1 },
			{ name: "Celá objednávka", quantity: 0, received: 3 },
		];
		const html = render({ ...quoted, goods: { ...quoted.goods, lines } });
		expect(html).toContain("prijaté 1 z 2");
		expect(html).toContain("prijaté 3)");
		expect(html).toContain("Časť tovaru sme prijali");
	});

	it("says the last day for the goods, or the rule when the day is not known", () => {
		const waiting = withPickup({ state: "none", quote: null });
		expect(render(waiting)).toContain("najneskôr 7. januára 2027");
		expect(render({ ...waiting, returnBy: null })).toContain("najneskôr do 14 dní od odstúpenia");
	});
});
