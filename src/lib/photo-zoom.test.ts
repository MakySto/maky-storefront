import { describe, expect, it } from "vitest";

import {
	FITTED_VIEW,
	fittedSize,
	holdsWholePhoto,
	keepInStage,
	zoomAround,
	zoomLimit,
	zoomStep,
} from "./photo-zoom";

const DESKTOP = { width: 1600, height: 700 };
const PHONE = { width: 366, height: 560 };

describe("how far a photograph opens up", () => {
	it("lets a 3000 px photograph go to its detail and stops a small one early", () => {
		const limit = (stage: typeof DESKTOP, width: number) =>
			zoomLimit(fittedSize(stage, { width, height: width }), width);

		expect(limit(DESKTOP, 3000)).toBe(4);
		expect(limit(DESKTOP, 1400)).toBe(2);
		expect(limit(DESKTOP, 500)).toBe(1.6);
		expect(limit(PHONE, 1400)).toBeCloseTo(1400 / 366);
	});

	it("takes one click to 2.5× at most, and to the limit of a smaller photograph", () => {
		expect(zoomStep(4)).toBe(2.5);
		expect(zoomStep(1.6)).toBe(1.6);
	});
});

describe("keeping the photograph on the stage", () => {
	const square = fittedSize(DESKTOP, { width: 3000, height: 3000 });

	it("fits the photograph inside the stage first", () => {
		expect(square).toEqual({ width: 700, height: 700 });
		expect(fittedSize(PHONE, { width: 1600, height: 600 })).toEqual({ width: 366, height: 137.25 });
	});

	it("stops at the photograph's own edges and centres the side that does not fill the stage", () => {
		// 700 × 2 = 1400 wide: narrower than the stage, so it cannot leave the middle; 1400 tall: 350 each way.
		expect(keepInStage({ scale: 2, x: 400, y: -900 }, DESKTOP, square)).toEqual({ scale: 2, x: 0, y: -350 });
	});

	it("returns to the fitted view at the original size", () => {
		expect(keepInStage({ scale: 0.8, x: 30, y: 30 }, DESKTOP, square)).toBe(FITTED_VIEW);
	});
});

describe("zooming around a point", () => {
	const pointOf = (view: typeof FITTED_VIEW, at: { x: number; y: number }) => ({
		x: (at.x - view.x) / view.scale,
		y: (at.y - view.y) / view.scale,
	});

	it("keeps the detail under the cursor where it is", () => {
		const cursor = { x: 200, y: -120 };
		const closer = zoomAround({ scale: 1.5, x: 40, y: 10 }, 3, cursor);
		const before = pointOf({ scale: 1.5, x: 40, y: 10 }, cursor);
		expect(pointOf(closer, cursor).x).toBeCloseTo(before.x);
		expect(pointOf(closer, cursor).y).toBeCloseTo(before.y);
	});

	it("carries the detail along when two fingers also move", () => {
		const moved = zoomAround(FITTED_VIEW, 2, { x: 50, y: 50 }, { x: 80, y: 20 });
		expect(pointOf(moved, { x: 80, y: 20 })).toEqual({ x: 50, y: 50 });
	});
});

describe("when the stored file is worth loading", () => {
	const url = "https://maky.store/_next/image?url=https%3A%2F%2Fcdn.maky.store%2Fa.jpg&w=1920&q=75";

	it("is not, when the optimizer's picture is already the whole photograph", () => {
		expect(holdsWholePhoto(url, 1400)).toBe(true);
	});

	it("is, when the photograph was made smaller, or nothing is known about it", () => {
		expect(holdsWholePhoto(url, 1920)).toBe(false);
		expect(holdsWholePhoto(url, 0)).toBe(false);
		expect(holdsWholePhoto("https://cdn.maky.store/a.jpg", 1400)).toBe(false);
	});
});
