import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { type FitmentApplication, type FitmentDataset } from "./contract";
import { uniqueProductRefs } from "./offers";
import { collectApplicationsForProduct, datasetSpeaksForProduct } from "./resolve";
import { validateFitmentDataset } from "./validate";
import { checkVehiclePages, vehiclePageOf } from "./vehicle-page-check";
import { type VehicleView } from "./vehicle-view";

/**
 * EVERY vehicle page of a real CFM release, for every car its selector can describe, against the resolver
 * (`vehicle-page-check.ts` says what is compared).
 *
 *   pnpm check:vehicle-pages                    the release the public manifest names, sha256 checked
 *   MAKY_FITMENT_DATASET_PATH=<maky_fitment_….json> pnpm exec vitest run src/lib/fitment/vehicle-page.check.test.ts
 *
 * `.github/workflows/vehicle-pages.yml` runs it, so a new release or a change to the page that would bring the
 * 2026-12-19 fault back fails there before it reaches the shop. Skipped without the file: `pnpm test` must not
 * depend on the network or on a 28 MB download.
 */
const PATH = process.env.MAKY_FITMENT_DATASET_PATH?.trim();
const available = Boolean(PATH && existsSync(PATH));

/**
 * The audit's measurement of 2026-12-19 on release 3.1.0-full-20261219.5 (VW Polo 6R, 2012, naked roof):
 * the external references CFM's applications name for each of the three cars. Checked while the release
 * carries the same 30 naked-roof sets for that page; a release that merges the duplicated pairs (CFM, not
 * yet approved: 4 / 18 / 10) changes the sample, and this says so instead of failing.
 */
const POLO_6R_2012 = {
	"3 doors, no glass roof": {
		answers: { doors: 3, glassRoof: "without" },
		refs: [
			"CFMP-B-MEN-02fbe087008480-000000",
			"CFMP-B-MEN-09d5f914aa4acc-000000",
			"CFMP-B-MEN-31e51db18c6d01-000000",
			"CFMP-B-MEN-3a84d7a27a80c0-000000",
			"CFMP-B-MEN-6b444dbcb3b039-000000",
			"CFMP-B-MEN-7d4bb93331db8f-000000",
			"CFMP-B-MEN-a7bb5ce1b4d117-000000",
			"CFMP-B-MEN-f13f933df03b7c-000000",
		],
	},
	"5 doors, no glass roof": { answers: { doors: 5, glassRoof: "without" }, count: 22 },
	"5 doors, glass roof": { answers: { doors: 5, glassRoof: "with" }, count: 14 },
} as const;

function load(): FitmentDataset {
	const text = readFileSync(PATH!, "utf8");
	const result = validateFitmentDataset(JSON.parse(text), { rawText: text });
	if (!result.ok) throw new Error(result.errors.join("; "));
	return result.dataset;
}

describe.skipIf(!available)("every vehicle page against the resolver", () => {
	const dataset = available ? load() : (null as unknown as FitmentDataset);
	const pageFor = (generationId: string, applications: FitmentApplication[], view: VehicleView) =>
		vehiclePageOf(dataset, generationId, applications, view);

	it("matches a single source-order pass over every product in the release", () => {
		// Invert the source once. A Set per product preserves row identity and order, collapsing
		// repeated variants within a row. Even a negative-only product has a (possibly empty) set.
		const expected = new Map<string, Set<FitmentApplication>>();
		for (const row of dataset.applications) {
			for (const { saleorProductId: id } of row.products) {
				let rows = expected.get(id);
				if (!rows) {
					rows = new Set();
					expected.set(id, rows);
				}
				if (!row.negative) rows.add(row);
			}
		}

		expect(expected.size).toBeGreaterThan(0);
		let positives = 0;
		for (const [id, rows] of expected) {
			expect(datasetSpeaksForProduct(dataset, id), id).toBe(true);
			const actual = collectApplicationsForProduct(dataset, id);
			expect(actual.length, id).toBe(rows.size);
			let index = 0;
			for (const row of rows) {
				expect(actual[index], `${id} at position ${index}`).toBe(row);
				index++;
			}
			positives += rows.size;
		}
		for (const id of ["", "unknown-product-outside-cfm"]) {
			expect(expected.has(id)).toBe(false);
			expect(datasetSpeaksForProduct(dataset, id)).toBe(false);
			expect(collectApplicationsForProduct(dataset, id)).toEqual([]);
		}
		console.log(
			`[product index check] ${dataset.datasetVersion}: ${expected.size} products, ${positives} positive product/row pairs`,
		);
	}, 60_000);

	it("also checks variants and explicit exclusions when the release has none", () => {
		// Isolate these cases in a separate snapshot. The full release above stays untouched.
		const row = dataset.applications.find((a) => !a.negative && a.products.length > 0)!;
		const product = row.products[0];
		const variant = { ...product, saleorVariantId: "another-variant" };
		const excluded = { ...product, saleorProductId: "negative-only" };
		const first = { ...row, applicationId: "z", products: [product, variant] };
		const negative = { ...row, negative: true, products: [variant, excluded] };
		const last = { ...row, applicationId: "a", products: [variant] };
		const sample = { ...dataset, applications: [first, negative, last] };
		const actual = collectApplicationsForProduct(sample, product.saleorProductId);
		expect(actual).toHaveLength(2);
		expect(actual[0]).toBe(first);
		expect(actual[1]).toBe(last);
		expect(datasetSpeaksForProduct(sample, excluded.saleorProductId)).toBe(true);
		expect(collectApplicationsForProduct(sample, excluded.saleorProductId)).toEqual([]);
	});

	it("lists and offers exactly what the resolver offers, on every page and for every answer", () => {
		const { totals, failures } = checkVehiclePages(dataset);
		console.log(
			`[vehicle-page check] ${dataset.datasetVersion}: ${totals.generations} generations, ${totals.pages} pages, ` +
				`${totals.listed} cards listed, ${totals.addable} addable, ${totals.unansweredHeld} held for an unanswered question, ` +
				`${failures.length} disagreements`,
		);
		expect(failures.slice(0, 50)).toEqual([]);
	}, 600_000);

	it("gives the audit's Polo 6R answers (2012, naked roof) where the release still carries that sample", () => {
		const polo = dataset.models.find((m) => m.name === "Polo");
		const generation = dataset.generations.find((g) => g.modelId === polo?.id && g.name === "6R");
		expect(generation, "VW Polo 6R is in the release").toBeDefined();
		const applications = dataset.applications.filter((a) => a.generationId === generation!.id);
		const naked = uniqueProductRefs(
			applications.filter((a) => a.qualifiers.roofTypes?.includes("naked-roof")),
		);
		const sample = POLO_6R_2012["3 doors, no glass roof"].refs;
		const refsOf = (ids: Iterable<string>) =>
			[...ids]
				.map((id) =>
					naked.find((r) => r.saleorProductId === id)!.externalReference.replace("cfm:product:", ""),
				)
				.sort();
		if (naked.length !== 30 || !sample.every((ref) => naked.some((r) => r.externalReference.endsWith(ref)))) {
			console.warn(
				`[vehicle-page check] ${dataset.datasetVersion}: the Polo 6R sample of release .5 does not apply (naked-roof sets: ${naked.length}); update POLO_6R_2012 with the release`,
			);
			return;
		}
		for (const [name, scenario] of Object.entries(POLO_6R_2012)) {
			const view: VehicleView = {
				year: 2012,
				roof: "naked-roof",
				brand: null,
				sort: null,
				...scenario.answers,
			};
			const { listed, cards } = pageFor(generation!.id, applications, view);
			const addable = listed
				.filter((ref) => cards.get(ref.saleorProductId)?.addable)
				.map((r) => r.saleorProductId);
			expect(listed.length, name).toBe("refs" in scenario ? scenario.refs.length : scenario.count);
			expect(addable.length, name).toBe(listed.length);
			if ("refs" in scenario) expect(refsOf(addable), name).toEqual([...scenario.refs].sort());
		}
		// "Neviem" for the glass roof: the sets for the roof without a window are listed and not addable.
		const unsure = pageFor(generation!.id, applications, {
			year: 2012,
			roof: "naked-roof",
			brand: null,
			sort: null,
			doors: 5,
		});
		expect(unsure.listed).toHaveLength(22);
		expect(unsure.listed.filter((ref) => unsure.cards.get(ref.saleorProductId)?.addable)).toHaveLength(14);
		// The address the selector wrote before this change (year and roof only): nothing addable.
		const old = pageFor(generation!.id, applications, {
			year: 2012,
			roof: "naked-roof",
			brand: null,
			sort: null,
		});
		expect(old.listed).toHaveLength(30);
		expect(old.listed.filter((ref) => old.cards.get(ref.saleorProductId)?.addable)).toEqual([]);
	});
});
