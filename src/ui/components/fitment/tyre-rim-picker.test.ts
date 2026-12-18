import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { tyreSizePagesOfRim } from "@/lib/tyre-size/size-pages";
import { filterRimSizes, TyreRimPicker } from "./tyre-rim-picker";
import { tyreWidthGroups } from "./tyre-size-directory";
import { TyreSizeLinks } from "./tyre-size-links";

const sizes = tyreSizePagesOfRim("17");
const widthHeading = (width: number) => `Šírka ${width} mm`;
const groups = tyreWidthGroups("sk-eur", sizes, null, widthHeading);

describe("tyre rim directory", () => {
	it("renders a link to each size in the served HTML, including sizes outside the shortcuts", () => {
		const html = renderToStaticMarkup(
			createElement(TyreRimPicker, {
				groups,
				labels: {
					search: "Rozmer",
					example: "205/50 R17",
					width: "Šírka",
					how: "Kde nájdem rozmer?",
					guide: "205/50 R17",
					sizes: "Rozmery",
					clear: "Zrušiť",
					all: "Všetky rozmery",
					empty: "Žiadne výsledky",
				},
			}),
		);
		expect(sizes.length).toBeGreaterThan(50);
		for (const { slug } of sizes) expect(html).toContain(`href="/sk/snehove-retaze/${slug}"`);
		expect(html).toContain('type="search"');
		expect(html).toContain('aria-label="Šírka 225 mm"');
		expect(html).toContain('<option value="225">');
	});

	it("narrows to one width without losing profiles or changing their order", () => {
		const picked = filterRimSizes(groups, "225");
		expect(picked.map((group) => group.width)).toEqual([225]);
		expect(picked[0]?.sizes.map(({ label }) => label)).toEqual(
			sizes.filter(({ width }) => width === 225).map(({ label }) => label),
		);
		expect(filterRimSizes(groups, "")).toEqual(groups);
	});

	it.each(["225/45 R17", "225-45-r17", " 225 45 r17 ", "22545", "2254517"])(
		"finds the same existing tyre page with %s",
		(value) => {
			const matches = filterRimSizes(groups, value).flatMap((group) => group.sizes);
			expect(matches.map((item) => item.label)).toEqual(["225/45 R17"]);
		},
	);

	it.each(["225/45 R18", "225/45R17.5", "225/95 R17", "arbitrary"])("keeps %s out of this rim", (term) => {
		expect(filterRimSizes(groups, term)).toEqual([]);
	});

	it("retains the translated address and shows unavailable sizes and the current page as text", () => {
		const entries = sizes.filter(({ label }) => label === "225/45 R17");
		const cz = tyreWidthGroups("cz-czk", entries, null, widthHeading);
		const unavailable = tyreWidthGroups("sk-eur", entries, new Set(), widthHeading);
		const html = renderToStaticMarkup(createElement(TyreSizeLinks, { groups: cz }));
		expect(html).toContain('href="/cz/snehove-retezy/225-45-r17"');
		const current = renderToStaticMarkup(createElement(TyreSizeLinks, { groups: cz, current: "225/45 R17" }));
		expect(current).toContain('aria-current="page"');
		expect(current).not.toContain("href=");
		const muted = renderToStaticMarkup(createElement(TyreSizeLinks, { groups: unavailable }));
		expect(muted).toContain("225/45 R17");
		expect(muted).not.toContain("href=");
	});
});
