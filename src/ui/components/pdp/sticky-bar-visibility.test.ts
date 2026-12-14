import { describe, expect, it } from "vitest";

import { stickyBarShouldShow } from "./sticky-bar-visibility";

describe("the phone buy bar", () => {
	it("stays away while the main buy button is on screen", () => {
		expect(stickyBarShouldShow(300)).toBe(false);
		expect(stickyBarShouldShow(1)).toBe(false);
	});

	it("stays away while the main buy button is still below the fold", () => {
		expect(stickyBarShouldShow(1200)).toBe(false);
	});

	it("comes once the main buy button has gone off the top", () => {
		expect(stickyBarShouldShow(0)).toBe(true);
		expect(stickyBarShouldShow(-80)).toBe(true);
	});

	it("is not shown when there is no main buy button to repeat", () => {
		expect(stickyBarShouldShow(null)).toBe(false);
	});
});
