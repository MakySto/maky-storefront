import { readFileSync, readdirSync } from "node:fs";
import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { GenerationChoice } from "@/lib/catalog-content/generation-choice";
import { GenerationPickerView } from "./generation-picker";

vi.mock("@/ui/atoms/link-with-channel", () => ({
	LinkWithChannel: ({ href, children }: { href: string; children: ReactNode }) =>
		createElement("a", { [href === "/kontakt" ? "data-help" : "href"]: href }, children),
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
	years: Array.from({ length: (to ?? 2027) - from + 1 }, (_, i) => from + i),
});
const choices = [
	choice("FN", 2025, null),
	choice("C8", 2018, 2025),
	choice("C7", 2011, 2018),
	choice("4F", 2005, 2011),
	choice("4B", 1998, 2005),
];

type Props = Partial<Parameters<typeof GenerationPickerView>[0]>;

function render(search = "", props: Props = {}, file = "sk-SK.json") {
	const html = renderToStaticMarkup(
		createElement(
			NextIntlClientProvider,
			{ locale: file.slice(0, 5), messages: load(file) as never } as never,
			createElement(GenerationPickerView, {
				model: "A6 Avant",
				choices,
				lastYear: 2027,
				search,
				...props,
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
	const help = [...html.matchAll(/<a data-help[^>]*>(.*?)<\/a>/g)].map(([, inner]) =>
		inner!
			.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " ")
			.trim(),
	);
	return { html, cards, help, status: /role="status"[^>]*>([^<]*)/.exec(html)?.[1] };
}

describe("GenerationPicker", () => {
	it("leaves the two generations of 2025 side by side, and says so in words", () => {
		const { cards, status } = render("year=2025");
		expect(status).toBe("V roku 2025 sa vyrábali dve generácie.");
		expect(cards.map((c) => c.href.split("/").at(-1))).toEqual(["fn?year=2025", "c8?year=2025"]);
		expect(cards[0]!.text).toBe(
			"Novšia generácia od 2025 A6 Avant FN Kombi Integrované lyžiny Zobraziť nosiče",
		);
		expect(cards[1]!.text).toContain("Staršia generácia 2018 – 2025 A6 Avant C8");
	});

	it("asks for the year first and preselects none", () => {
		const { html, cards, status } = render();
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
		const { cards } = render(`year=${year}`);
		expect(cards.map((c) => c.href)).toEqual(slugs.map((slug) => `/sk/audi/a6-avant/${slug}?year=${year}`));
	});

	it("hands the other answers on and drops what is not one", () => {
		const { cards } = render(
			"year=2025&roof=flush-rails&doors=5&month=3&brand=thule&sort=price_asc&utm_source=x",
		);
		expect(cards[0]!.href).toBe(
			"/sk/audi/a6-avant/fn?year=2025&roof=flush-rails&doors=5&month=3&brand=thule&sort=price_asc",
		);
	});

	it.each(["year=1990", "year=abc", "year=2099"])("ignores %s", (search) => {
		expect(render(search).cards.map((c) => c.href)).toEqual(choices.map((c) => c.href));
	});

	it("says that the shop has no set for the year before the click, and only for that year", () => {
		const late = [choices[0]!, { ...choices[1]!, years: [2019, 2020, 2021, 2022, 2023, 2024, 2025] }];
		const card = (search: string) => render(search, { choices: late }).cards.at(-1)!.text;
		expect(card("year=2018")).toMatch(/Pre rok 2018 tu zostavu nemáme\.$/);
		expect(card("year=2019")).toMatch(/Zobraziť nosiče$/);
		expect(card("")).toMatch(/Zobraziť nosiče$/);
	});

	it("shows a generation without a page in the market, and leads its owner to us instead of to a 404", () => {
		const { cards, help, status } = render("year=2025", {
			choices: [{ ...choices[0]!, href: null }, ...choices.slice(1)],
		});
		expect(status).toBe("V roku 2025 sa vyrábali dve generácie.");
		expect(cards.map((c) => c.href)).toEqual(["/sk/audi/a6-avant/c8?year=2025"]);
		expect(help[0]).toBe(
			"Novšia generácia od 2025 A6 Avant FN Kombi Integrované lyžiny Napíšte nám, overíme to.",
		);
	});

	it("calls a generation without a name of its own by its model", () => {
		const { cards } = render("", {
			model: "Wagon R+",
			choices: [choice("", 2003, 2008), { ...choice("", 1998, 2003), id: "older" }],
		});
		expect(cards[0]!.text).toBe(
			"Novšia generácia 2003 – 2008 Wagon R+ Kombi Integrované lyžiny Zobraziť nosiče",
		);
	});

	it("keeps the same place on every card once one of them has a picture", () => {
		const place = /bg-surface-muted block aspect-3\/2/g;
		const photo = {
			alt: "",
			credited: true,
			variants: [{ url: "/vehicle-media/sk/a.webp", width: 960, height: 640, format: "webp" as const }],
		};
		expect(render().html.match(place)).toBeNull();
		const { html } = render("", { pictures: { FN: photo } });
		expect(html.match(place)).toHaveLength(5);
		expect(html.split('src="/vehicle-media/')).toHaveLength(2);
	});

	it("draws the roof beside a generation without a picture only when it is sold for that one roof", () => {
		const photo = {
			alt: "",
			credited: false,
			variants: [{ url: "/vehicle-media/sk/a.webp", width: 960, height: 640, format: "webp" as const }],
		};
		const cards: GenerationChoice[] = [
			choice("FN", 2025, null),
			choice("C8", 2018, 2025),
			{ ...choice("C7", 2011, 2018), roofs: ["flush-rails", "raised-rails"] },
			{ ...choice("4F", 2005, 2011), roofs: [] },
		];
		const { html } = render("", { choices: cards, pictures: { FN: photo } });
		const [fn, c8, c7, f4] = html.split("<a ").slice(1);
		expect([fn, c8, c7, f4].map((card) => card!.includes("roof-types"))).toEqual([false, true, false, false]);
		expect([c7, f4].every((card) => card!.includes("lucide-car"))).toBe(true);
	});

	it.each(readdirSync(DIR))("%s has every word", (file) => {
		for (const search of ["", "year=2020", "year=2025"]) {
			const { html } = render(search, { choices: choices.map((c) => ({ ...c, years: [2025] })) }, file);
			expect(html).not.toMatch(/generationPicker|selector\.|\{|fitment\./);
		}
	});
});
