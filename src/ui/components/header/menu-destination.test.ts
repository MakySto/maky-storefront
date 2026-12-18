import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { navigationState } from "./current-navigation";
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

describe("the current category on a retained route", () => {
	const parent = { page: "/sk/nosice-bicyklov-na-strechu", parent: "/sk/nosice-bicyklov" };

	it("marks only the exact destination as the current page and a child as a location", () => {
		expect(navigationState("/sk-eur/categories/nosice-bicyklov", parent.parent, null)).toBe("page");
		expect(navigationState("/sk-eur/categories/nosice-bicyklov-na-strechu", parent.parent, parent)).toBe(
			"location",
		);
		expect(navigationState("/de-eur/znacky/thule", "/de/marken", null)).toBe("location");
		expect(navigationState("/sk/snehove-retaze/r17", "/sk/snehove-retaze", null)).toBe("location");
		expect(navigationState("/de-eur/categories/dachtraeger/bmw", "/de/dachtraeger", null)).toBe("location");
	});

	it("ignores a hidden sibling after navigation, then restores the parent on Back", () => {
		for (const path of [
			"/sk/stresne-boxy",
			"/sk/nosice-bicyklov-epos-2",
			"/sk/pages/nosice-bicyklov",
			"/cz/nosice-bicyklov",
		]) {
			expect(navigationState(path, parent.parent, parent)).toBeUndefined();
		}
		expect(navigationState("/sk/stresne-boxy", "/sk/stresne-boxy", parent)).toBe("page");
		expect(navigationState(parent.page, parent.parent, parent)).toBe("location");
		expect(navigationState(parent.page, parent.parent, null)).toBeUndefined();
	});
});
