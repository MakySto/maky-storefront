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
	it("keeps the photo decorative and separate from the only heading and the CMS introduction", () => {
		const html = renderToStaticMarkup(
			createElement(CategoryHero, {
				title: "Výber nosiča",
				compact: true,
				breadcrumbs: [],
				photo: { url: "/krajina.jpg", source: "cms", position: "30% 65%", mobilePosition: "70% 55%" },
				description: "Prvá veta. Ďalšie informácie.",
				disclosure: { more: "Viac", less: "Menej" },
			}),
		);
		expect(html.match(/<h1[ >]/g)).toHaveLength(1);
		expect(html).toMatch(/<h1 class="text-category-heading /);
		expect(html).toMatch(/<img [^>]*alt=""/);
		expect(html).toContain("--banner-pos:30% 65%");
		expect(html).toContain("--banner-pos-mobile:70% 55%");
		expect(html).toContain("Prvá veta.</p><details");
		expect(html).toContain("Ďalšie informácie.");
	});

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
