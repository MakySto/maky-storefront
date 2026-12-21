import { readFileSync, readdirSync } from "node:fs";
import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { GenerationChoice } from "@/lib/catalog-content/generation-choice";
import { GenerationPickerView } from "./generation-picker";

vi.mock("@/ui/atoms/link-with-channel", () => ({
	LinkWithChannel: ({ href, children }: { href: string; children: ReactNode }) =>
		createElement("a", { "data-help": href }, children),
}));

const DIR = "src/i18n/messages";
const load = (file: string) => JSON.parse(readFileSync(`${DIR}/${file}`, "utf8")) as Record<string, any>;

const choice = (name: string, from: number, to: number | null): GenerationChoice => ({
	id: name,
	href: `/sk/audi/a6-avant/${name.toLowerCase()}`,
	name,
	from,
	to,
	body: "estate",
	roofs: ["flush-rails"],
});
const choices = [
	choice("FN", 2025, null),
	choice("C8", 2018, 2025),
	choice("C7", 2011, 2018),
	choice("4F", 2005, 2011),
	choice("4B", 1998, 2005),
];

function render(
	layout: "pair" | "year",
	search = "",
	file = "sk-SK.json",
	pictures?: Record<string, ReactNode>,
) {
	const html = renderToStaticMarkup(
		createElement(
			NextIntlClientProvider,
			{ locale: file.slice(0, 5), messages: load(file) as never } as never,
			createElement(GenerationPickerView, {
				layout,
				model: "A6 Avant",
				choices,
				lastYear: 2027,
				search,
				pictures,
			}),
		),
	);
	const cards = [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(([, href, inner]) => ({
		href: href!.replaceAll("&amp;", "&"),
		text: inner!
			.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " ")
			.trim(),
	}));
	return { html, cards, status: /role="status"[^>]*>([^<]*)/.exec(html)?.[1] };
}

describe("GenerationPicker", () => {
	it("puts the two generations of 2025 first and side by side, and says so in words", () => {
		const { cards, status } = render("pair");
		expect(status).toBe("V roku 2025 sa vyrábali dve generácie.");
		expect(cards.map((c) => c.href.split("/").at(-1))).toEqual(["fn", "c8", "c7", "4f", "4b"]);
		expect(cards[0]!.text).toBe(
			"Novšia generácia od 2025 A6 Avant FN Kombi Integrované lyžiny Zobraziť nosiče",
		);
		expect(cards[1]!.text).toContain("Staršia generácia 2018 – 2025 A6 Avant C8");
	});

	it("asks for the year first and preselects none", () => {
		const { html, cards, status } = render("year");
		expect(status).toBe("5 generácií");
		expect(cards).toHaveLength(5);
		expect(html).toContain('<option value="" selected="">Všetky roky</option><option value="2027">');
		expect(html).toContain('<option value="1998">1998</option></select>');
	});

	it.each([
		["2005", ["4f", "4b"]],
		["2011", ["c7", "4f"]],
		["2018", ["c8", "c7"]],
		["2025", ["fn", "c8"]],
		["2020", ["c8"]],
	])("a car from %s: every generation built that year and no other", (year, slugs) => {
		const { cards } = render("year", `year=${year}`);
		expect(cards.map((c) => c.href)).toEqual(slugs.map((slug) => `/sk/audi/a6-avant/${slug}?year=${year}`));
	});

	it("hands the other answers on and drops what is not one", () => {
		const { cards } = render(
			"year",
			"year=2025&roof=flush-rails&doors=5&month=3&brand=thule&sort=price_asc&utm_source=x",
		);
		expect(cards[0]!.href).toBe(
			"/sk/audi/a6-avant/fn?year=2025&roof=flush-rails&doors=5&month=3&brand=thule&sort=price_asc",
		);
	});

	it.each(["year=1990", "year=abc", "year=2099"])("ignores %s", (search) => {
		expect(render("year", search).cards.map((c) => c.href)).toEqual(choices.map((c) => c.href));
	});

	it("keeps the same place on every card once one of them has a picture", () => {
		const place = /aspect-3\/2/g;
		expect(render("pair").html.match(place)).toBeNull();
		const { html } = render("pair", "", "sk-SK.json", { FN: createElement("i", null, "photo") });
		expect(html.match(place)).toHaveLength(5);
	});

	it.each(readdirSync(DIR))("%s has every word", (file) => {
		for (const layout of ["pair", "year"] as const) {
			for (const search of ["", "year=2020", "year=2025"]) {
				const { html } = render(layout, search, file);
				expect(html).not.toMatch(/generationPicker|selector\.|\{|fitment\./);
			}
		}
	});
});
