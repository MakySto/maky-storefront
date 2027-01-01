import { describe, expect, it } from "vitest";

import { narrowPicture, newestPicture, type VehiclePicture } from "./released";

const picture = (name: string, widths = [320, 640, 960]): VehiclePicture => ({
	alt: "",
	credited: false,
	variants: widths.flatMap((width) =>
		(["avif", "webp"] as const).map((format) => ({
			width,
			height: (width * 2) / 3,
			format,
			url: `/vehicle-media/sk/${name}-${width}.${format}`,
		})),
	),
});
const car = (id: string, productionYearFrom: number, productionYearTo: number | null) => ({
	id,
	productionYearFrom,
	productionYearTo,
});

describe("the picture of a whole model", () => {
	const photos: Record<string, VehiclePicture> = { c7: picture("c7"), c8: picture("c8"), fn: picture("fn") };
	const shownBy = (...cars: ReturnType<typeof car>[]) => newestPicture(cars, ({ id }) => photos[id] ?? null);

	it("is its newest generation's, whatever order the export lists them in", () => {
		expect(shownBy(car("c8", 2018, 2025), car("fn", 2025, null), car("c7", 2011, 2018))).toBe(photos.fn);
	});

	it("is the next one's where the newest has no photo, and none where no generation has", () => {
		expect(shownBy(car("c7", 2011, 2018), car("x", 2026, null), car("c8", 2018, 2025))).toBe(photos.c8);
		expect(shownBy(car("x", 2026, null))).toBeNull();
		expect(shownBy()).toBeNull();
	});

	it("is the one still built where two began in the same year", () => {
		expect(shownBy(car("c7", 2018, 2022), car("c8", 2018, null))).toBe(photos.c8);
		expect(shownBy(car("c8", 2018, null), car("c7", 2018, 2022))).toBe(photos.c8);
	});
});

describe("the files of a small place", () => {
	const widths = (shown: VehiclePicture) => shown.variants.map(({ width, format }) => `${width} ${format}`);

	it("are only those no wider than it can use", () => {
		expect(widths(narrowPicture(picture("fn"), 320))).toEqual(["320 avif", "320 webp"]);
		expect(widths(narrowPicture(picture("fn"), 640))).toHaveLength(4);
	});

	it("are all of them where none is that narrow: a photo too wide is better than none", () => {
		expect(widths(narrowPicture(picture("fn", [960]), 320))).toEqual(["960 avif", "960 webp"]);
	});
});
