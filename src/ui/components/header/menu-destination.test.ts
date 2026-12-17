import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MenuDestination } from "./menu-destination";

vi.mock("next/navigation", () => ({
	usePathname: () => "/de-eur/categories/fahrradtraeger",
	useParams: () => ({ channel: "de-eur" }),
}));

describe("the shared desktop and mobile menu destination", () => {
	it("matches a localized category after rewriting and keeps the dropdown's keyboard props", () => {
		const html = renderToStaticMarkup(
			createElement(MenuDestination, {
				itemKey: "bikeCarriers",
				href: "/de/fahrradtraeger",
				label: "Fahrradträger",
				role: "menuitem",
				tabIndex: -1,
			}),
		);
		expect(html).toContain('href="/de/fahrradtraeger"');
		expect(html).toContain('aria-current="page"');
		expect(html).toContain('role="menuitem"');
		expect(html).toContain('tabindex="-1"');
		expect(html).toContain("Fahrradträger");
	});

	it("leaves other categories and secondary links unselected in the drawer", () => {
		for (const [itemKey, href] of [
			["roofRacks", "/de/dachtraeger"],
			["brands", "/de/marken"],
		]) {
			const html = renderToStaticMarkup(createElement(MenuDestination, { itemKey, href, label: itemKey }));
			expect(html).not.toContain("aria-current=");
			expect(html).not.toContain('role="menuitem"');
			expect(html).not.toContain('tabindex="-1"');
		}
	});
});
