import { describe, expect, it } from "vitest";
import { type FitmentDataset } from "@/lib/fitment/contract";
import { fitIn } from "./fit-basis";
import versions from "./__fixtures__/fit-version.json";
import fixture from "@/lib/fitment/fixtures/dataset-v1.json";

const NOW = Date.parse("2026-12-23T00:00:00Z");
const demo = fixture as unknown as FitmentDataset;
const [row] = demo.applications.filter(({ products }) =>
	products.some(({ saleorVariantId }) => saleorVariantId),
);
const offer = row!.products.find(({ saleorVariantId }) => saleorVariantId)!;
const product = { productId: offer.saleorProductId!, variantId: offer.saleorVariantId! };
const live = (over: object = {}): FitmentDataset => ({ ...real, ...over }) as FitmentDataset;
const real = {
	...demo,
	datasetVersion: "3.1.0-full",
	demoCatalogue: undefined,
	source: { ...demo.source, system: "cfm" },
	generatedAt: "2026-12-20T00:00:00Z",
	validity: { ...demo.validity, staleAfterDays: 30, validUntil: null },
} as unknown as FitmentDataset;

describe("what an answer about fit stands on", () => {
	it("is nothing at all in test data and in data past their date", () => {
		expect(fitIn(demo, product, NOW)).toEqual({ state: "unavailable" });
		expect(fitIn(live({ generatedAt: "2026-01-01T00:00:00Z" }), product, NOW)).toEqual({
			state: "unavailable",
		});
	});

	it("tells an empty result from a version", () => {
		expect(fitIn(live(), product, NOW)).toMatchObject({ state: "rows" });
		expect(fitIn(live(), { ...product, variantId: "nobody" }, NOW)).toEqual({ state: "none" });
		expect(fitIn(live({ applications: [] }), product, NOW)).toEqual({ state: "none" });
	});

	it("changes with the rows of the variant and not with the rest of the data", () => {
		const before = fitIn(live(), product, NOW);
		expect(fitIn(live({ datasetVersion: "3.2.0-full" }), product, NOW)).toEqual(before);
		const changed = demo.applications.map((each) => (each === row ? { ...each, confidence: 0.1 } : each));
		expect(fitIn(live({ applications: changed }), product, NOW)).not.toEqual(before);
	});

	// CFM has to come to the same version by itself, so the recipe is written down with examples both can check.
	it.each(versions.cases)("has the version anybody can compute: $name", ({ rows, version }) => {
		const data = live({ applications: rows as unknown as FitmentDataset["applications"] });
		const { productId, variantId } = versions;
		expect(fitIn(data, { productId, variantId }, NOW)).toEqual(
			version ? { state: "rows", version } : { state: "none" },
		);
	});
});
