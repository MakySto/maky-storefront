import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FitmentDataset } from "./contract";

/** Which photos the selector's steps bring. Synthetic cars and photos: the point is which car each step shows. */
const mocks = vi.hoisted(() => ({ loadFitmentDataset: vi.fn(), vehiclePicture: vi.fn() }));
vi.mock("./provider", () => ({ loadFitmentDataset: mocks.loadFitmentDataset }));
vi.mock("@/lib/vehicle-media/released", async (original) => ({
	...(await original<typeof import("@/lib/vehicle-media/released")>()),
	smallGenerationPicture: mocks.vehiclePicture,
}));

import { loadSelectorStep } from "./selector-actions";

const generation = (id: string, modelId: string, from: number, to: number | null) => ({
	id,
	modelId,
	name: id.toUpperCase(),
	productionYearFrom: from,
	productionYearTo: to,
	qualifiers: {},
});
const dataset = {
	generatedAt: "2026-12-30T00:00:00Z",
	makes: [{ id: "audi", name: "Audi" }],
	models: [
		{ id: "a6", makeId: "audi", name: "A6" },
		{ id: "100", makeId: "audi", name: "100" },
	],
	generations: [
		generation("c7", "a6", 2011, 2018),
		generation("c8", "a6", 2018, 2025),
		generation("c4", "100", 1990, 1994),
	],
	applications: [],
} as unknown as FitmentDataset;

const where = { language: "sk", market: "sk" };
const shown = async (input: Parameters<typeof loadSelectorStep>[0]) => {
	const { pictures } = await loadSelectorStep(input);
	return pictures && Object.fromEntries(Object.entries(pictures).map(([id, { alt }]) => [id, alt]));
};

beforeEach(() => {
	mocks.loadFitmentDataset.mockResolvedValue({ dataset, status: { isFixture: false } });
	mocks.vehiclePicture.mockReset();
	mocks.vehiclePicture.mockImplementation((id: string) =>
		id === "c4" ? null : { alt: id, credited: false, variants: [] },
	);
});

describe("the photos of a selector step", () => {
	it("show each model by its newest generation, and leave out a model that has none", async () => {
		expect(await shown({ makeId: "audi", ...where })).toEqual({ a6: "c8" });
	});

	it("show both generations of a year that names two, then the one that was chosen", async () => {
		const year = { makeId: "audi", modelId: "a6", year: 2018, ...where };
		expect(await shown(year)).toEqual({ c7: "c7", c8: "c8" });
		expect(await shown({ ...year, generationId: "c7" })).toEqual({ c7: "c7" });
		expect(await shown({ ...year, year: 2015 })).toEqual({ c7: "c7" });
	});

	it("are not sent where no car is shown, or to a caller that gave no market", async () => {
		expect(await shown(where)).toBeNull();
		expect(await shown({ makeId: "audi", modelId: "a6", ...where })).toBeNull();
		expect(await shown({ makeId: "audi", language: "sk" })).toBeNull();
		expect(mocks.vehiclePicture).not.toHaveBeenCalled();
	});
});
