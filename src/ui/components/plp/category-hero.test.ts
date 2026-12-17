import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CategoryHero } from "./category-hero";

function render(description: string) {
	return renderToStaticMarkup(
		createElement(CategoryHero, {
			title: "Nosiče bicyklov",
			description,
			compact: true,
			breadcrumbs: [],
			disclosure: { more: "Zobraziť viac", less: "Zobraziť menej" },
		}),
	);
}

describe("compact category introduction", () => {
	it("keeps the first sentence visible and all further advice in a native disclosure", () => {
		const html = render("Máte ťažné zariadenie? Ľahšie naložíte bicykel. Strecha ostáva voľná.");
		expect(html).toContain("<p>Máte ťažné zariadenie?</p><details");
		expect(html).toMatch(/<summary.*Zobraziť viac.*Zobraziť menej.*<\/summary>/);
		expect(html).toContain("Ľahšie naložíte bicykel. Strecha ostáva voľná.</p></details>");
	});

	it("skips the expander for a single sentence with a decimal number", () => {
		const html = render("Nosnosť je 17.5 kg.");
		expect(html).toContain("Nosnosť je 17.5 kg.");
		expect(html).not.toContain("<details");
	});
});
