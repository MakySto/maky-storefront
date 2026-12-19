import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TyreFamilyRail } from "./tyre-family-rail";

describe("model navigation", () => {
	it("renders every model link before hydration and associates the local controls with the list", () => {
		const links = Array.from({ length: 14 }, (_, i) =>
			createElement(
				"li",
				{ key: i },
				createElement("a", { href: "/sk/snehove-retaze/model-" + i }, String(i)),
			),
		);
		const html = renderToStaticMarkup(
			createElement(
				TyreFamilyRail,
				{
					heading: createElement("h2", { id: "tyre-family-directory" }, "Modely"),
					previous: "Predchádzajúce",
					next: "Ďalšie",
				},
				links,
			),
		);
		const id = html.match(/<ul id="([^"]+)"/)?.[1];
		expect(id).toBeTruthy();
		expect(html.split('aria-controls="' + id + '"')).toHaveLength(3);
		expect(html).toContain('aria-label="Predchádzajúce"');
		expect(html).toContain('aria-label="Ďalšie"');
		for (const i of links.keys()) expect(html).toContain('href="/sk/snehove-retaze/model-' + i + '"');
	});
});
