import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SubcategoryNav, type SubcategoryChip } from "./subcategory-nav";

/**
 * The sub-category row while the listing is narrowed to a car: each shelf says how many of the car's sets it
 * holds, so a shopper sees where the sets are before clicking a brand that has none.
 */

const chip = (over: Partial<SubcategoryChip>): SubcategoryChip => ({
	id: "c",
	href: "/sk/x",
	name: "Thule strešné nosiče",
	label: "Thule strešné nosiče",
	current: false,
	...over,
});

const render = (chips: SubcategoryChip[]) =>
	renderToStaticMarkup(createElement(SubcategoryNav, { label: "Podkategórie", allLabel: "Všetko", chips }));

describe("SubcategoryNav with the car's set counts", () => {
	it.each(["na-strechu", "na-tazne-zariadenie", "na-zadne-dvere"])(
		"uses the catalogue slug for the %s illustration without changing the translated link",
		(mount) => {
			const html = render([
				chip({
					baseSlug: "nosice-bicyklov-" + mount,
					href: "/de/fahrradtraeger",
					name: "Fahrradträger",
					label: "Fahrradträger",
				}),
			]);
			expect(html).toContain('href="/de/fahrradtraeger"');
			expect(html).toMatch(/<svg [^>]*aria-hidden="true"/);
			expect(html).toContain("Fahrradträger</a>");
		},
	);

	it("shows the count beside the name and says it in words to a screen reader", () => {
		const html = render([chip({ vehicleCount: 12, vehicleCountLabel: "12 sád pre vaše auto" })]);
		expect(html).toContain('aria-hidden="true"');
		expect(html).toMatch(/>12<\/span>/);
		expect(html).toContain('<span class="sr-only">, 12 sád pre vaše auto</span>');
	});

	it("keeps a shelf with none of the car's sets a link, quieter, showing 0", () => {
		const html = render([chip({ vehicleCount: 0, vehicleCountLabel: "0 sád pre vaše auto" })]);
		expect(html).toContain('href="/sk/x"');
		expect(html).toMatch(/>0<\/span>/);
		expect(html).toContain("text-text-tertiary");
	});

	it("gives every chip its own positioned box, so the screen-reader words stay inside the row's scroller", () => {
		// Without it the absolutely positioned `sr-only` span widened the whole phone page to the row's length.
		const html = render([chip({ vehicleCount: 3, vehicleCountLabel: "3 sady pre vaše auto" })]);
		const anchor = html.match(/<a [^>]*class="([^"]*)"/);
		expect(anchor?.[1].split(" ")).toContain("relative");
	});

	it("names the family chip by the family and the count when its label is 'Všetko'", () => {
		const html = render([
			chip({
				name: "Strešné nosiče",
				label: null,
				current: true,
				vehicleCount: 16,
				vehicleCountLabel: "16 sád pre vaše auto",
			}),
		]);
		expect(html).toContain('aria-label="Strešné nosiče, 16 sád pre vaše auto"');
		expect(html).toContain('aria-current="page"');
	});

	it("shows no count without a car", () => {
		const html = render([chip({})]);
		expect(html).not.toContain("sr-only");
		expect(html).not.toContain('aria-hidden="true"');
	});
});
