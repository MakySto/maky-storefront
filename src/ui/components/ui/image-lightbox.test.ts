import { describe, expect, it } from "vitest";

import { imageAlt, imageNavigationLabel, imageSwipeStep } from "./image-lightbox";

describe("product image alternative text", () => {
	it("keeps a meaningful Saleor ALT value", () => {
		expect(imageAlt({ url: "/orbit.jpg", alt: "Menabo ORBIT 3 zozadu" }, "Menabo ORBIT 3", 2)).toBe(
			"Menabo ORBIT 3 zozadu",
		);
	});

	it("uses the product name only for the primary image", () => {
		const image = { url: "/orbit.jpg", alt: "  " };
		expect(imageAlt(image, "Menabo ORBIT 3", 0)).toBe("Menabo ORBIT 3");
		expect(imageAlt(image, "Menabo ORBIT 3", 1)).toBe("");
	});

	it("always gives image controls an accessible name", () => {
		const image = { url: "/orbit.jpg", alt: null };
		expect(imageNavigationLabel(image, "Menabo ORBIT 3", 1)).toBe("Menabo ORBIT 3 – 2");
	});
});

describe("swiping the enlarged product photograph", () => {
	it("moves forward on a left swipe and back on a right swipe", () => {
		expect(imageSwipeStep(-120, 10)).toBe(1);
		expect(imageSwipeStep(85, -12)).toBe(-1);
	});

	it("ignores small movements, vertical touches and ambiguous diagonals", () => {
		expect(imageSwipeStep(12, 0)).toBe(0);
		expect(imageSwipeStep(-42, 100)).toBe(0);
		expect(imageSwipeStep(75, -74)).toBe(0);
	});
});
