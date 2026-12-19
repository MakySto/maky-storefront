import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { type FitmentApplication, type FitmentDataset, type RoofType } from "./contract";
import { offerFitsByProduct, roofsOf } from "./offer-fit";
import { uniqueProductRefs } from "./offers";
import { ABSENT_UNDER_PARTIAL_COVERAGE, resolveVehicleOutcome } from "./resolve";
import { variantAsked } from "./selector-plan";
import { validateFitmentDataset } from "./validate";
import { cardFits, pageSelection, settleView } from "./vehicle-page-fit";
import { applicationsForView, yearsOnOffer, type VehicleView } from "./vehicle-view";

/**
 * EVERY vehicle page of a real CFM release, for every car its selector can describe, against the resolver.
 *
 *   MAKY_FITMENT_DATASET_PATH=<maky_fitment_….json> pnpm exec vitest run src/lib/fitment/vehicle-page.check.test.ts
 *
 * CI runs it on the release the public manifest names (`.github/workflows/fitment-catalog-check.yml`), so a
 * new release or import that would bring the 2026-12-19 fault back fails there before it reaches the shop.
 * Skipped without the file: `pnpm test` must not depend on the network or on a 28 MB download.
 *
 * For each generation with applications, each year a set is on offer, each roof, and each combination of
 * the answers the selector can give for that generation (doors, body, glass roof, roof height: every value
 * and "not answered"; on a year where a window turns by the month, every month and "Neviem"), the page is
 * computed as the page computes it (`settleView`, `applicationsForView`, the roof tab, `cardFits`) and
 * compared with `resolveVehicleOutcome` for the same selection:
 *
 *   1. a card adds to the cart exactly when the resolver offers the set (a fit, or a fit that depends on the
 *      month): no set the resolver does not offer has an add button, and none it offers is missing;
 *   2. no set is listed that the resolver rules out, or for which it finds no application that holds for
 *      this car (an absent row: a five-door set for a three-door car is absent, not ruled out, where CFM does
 *      not claim the make complete) — a set is listed only through an application that holds, or that holds
 *      but for a question still open;
 *   3. a page with an unanswered question that a set depends on has no add button on that set.
 *
 * Saleor's availability is not here: it is live data and the page asks for it per request. What CFM says a
 * set is FOR is all this checks, and it is the part that went wrong.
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

type Answers = Pick<VehicleView, "doors" | "bodyType" | "glassRoof" | "roofHeight" | "manufactureMonth">;

/** Every combination of the values in `domains`, `undefined` standing for "not answered". */
function combinations(domains: { [K in keyof Answers]?: readonly (Answers[K] | undefined)[] }): Answers[] {
	let out: Answers[] = [{}];
	for (const [key, values] of Object.entries(domains) as [keyof Answers, readonly unknown[]][]) {
		out = out.flatMap((answers) => values.map((value) => ({ ...answers, [key]: value })));
	}
	return out;
}

const windowTurnsByMonth = (application: FitmentApplication, year: number) =>
	(application.window.startPrecision === "month" && application.window.from.year === year) ||
	(application.window.to !== null &&
		application.window.endPrecision === "month" &&
		application.window.to.year === year);

describe.skipIf(!available)("every vehicle page against the resolver", () => {
	const dataset = available ? load() : (null as unknown as FitmentDataset);
	// Asked at the moment the release was made: whether it is still young enough is `isDatasetStale`'s question.
	const now = available ? Date.parse(dataset.generatedAt) : 0;
	const currentYear = new Date(now).getUTCFullYear();

	function pageFor(generationId: string, applications: FitmentApplication[], view: VehicleView) {
		const settled = settleView(dataset, generationId, view);
		const listedApplications = applicationsForView(applications, settled);
		const refs = uniqueProductRefs(listedApplications);
		const fits = offerFitsByProduct(listedApplications);
		const roof = settled.roof;
		const listed = refs.filter((ref) => !roof || roofsOf(fits.get(ref.saleorProductId)).includes(roof));
		const selection = pageSelection(dataset, generationId, settled);
		const cards = cardFits(dataset, selection, listedApplications, refs, roof, now);
		return { settled, selection, listed, cards };
	}

	it("lists and offers exactly what the resolver offers, on every page and for every answer", () => {
		const byGeneration = new Map<string, FitmentApplication[]>();
		for (const application of dataset.applications) {
			const list = byGeneration.get(application.generationId);
			if (list) list.push(application);
			else byGeneration.set(application.generationId, [application]);
		}

		const failures: string[] = [];
		const totals = { generations: 0, pages: 0, listed: 0, addable: 0, unansweredHeld: 0 };
		for (const generation of dataset.generations) {
			const applications = byGeneration.get(generation.id);
			if (!applications) continue;
			totals.generations += 1;
			const scoped = { ...dataset, applications };
			const q = generation.qualifiers ?? {};
			const subject = { id: generation.id, glassRoof: q.glassRoof, roofHeight: q.roofHeight };
			const roofs = [...new Set(applications.flatMap((a) => a.qualifiers.roofTypes ?? []))] as RoofType[];
			const span = { from: generation.productionYearFrom, to: generation.productionYearTo };
			for (const year of yearsOnOffer(applications, span, currentYear)) {
				const months = applications.some((a) => windowTurnsByMonth(a, year))
					? [undefined, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
					: [undefined];
				const domains = {
					doors: [undefined, ...((q.doors?.length ?? 0) > 1 ? q.doors! : [])],
					bodyType: [undefined, ...((q.bodyTypes?.length ?? 0) > 1 ? q.bodyTypes! : [])],
					glassRoof: variantAsked(applications, subject, "glassRoof")
						? [undefined, "with" as const, "without" as const]
						: [undefined],
					roofHeight: variantAsked(applications, subject, "roofHeight")
						? [undefined, "standard" as const, "high" as const]
						: [undefined],
					manufactureMonth: months,
				};
				for (const roof of roofs) {
					for (const answers of combinations(domains)) {
						totals.pages += 1;
						const view: VehicleView = { year, roof, brand: null, sort: null, ...answers };
						const { selection, listed, cards } = pageFor(generation.id, applications, view);
						const outcome = resolveVehicleOutcome(scoped, selection, { now });
						const offered = new Set(
							[...outcome.verified, ...outcome.monthDependent].map((o) => o.ref.saleorProductId),
						);
						const ruledOut = new Set(
							[...outcome.rejected, ...outcome.unconfirmed]
								.filter(
									(o) => o.result.verdict === "NO_FIT" || o.result.reason === ABSENT_UNDER_PARTIAL_COVERAGE,
								)
								.map((o) => o.ref.saleorProductId),
						);
						const ambiguous = new Set(
							outcome.unconfirmed
								.filter((o) => o.result.reason === "qualifier-not-answered")
								.map((o) => o.ref.saleorProductId),
						);
						const addable = new Set(
							listed.filter((ref) => cards.get(ref.saleorProductId)?.addable).map((r) => r.saleorProductId),
						);
						totals.listed += listed.length;
						totals.addable += addable.size;
						const where = `${generation.id} ${year} ${roof} ${JSON.stringify(answers)}`;
						for (const id of addable)
							if (!offered.has(id)) failures.push(`${where}: ${id} addable, resolver does not offer it`);
						for (const id of offered)
							if (!addable.has(id))
								failures.push(`${where}: ${id} offered by the resolver, not addable on the page`);
						for (const ref of listed) {
							if (ruledOut.has(ref.saleorProductId))
								failures.push(
									`${where}: ${ref.saleorProductId} listed, no application of it holds for this car`,
								);
							if (ambiguous.has(ref.saleorProductId)) {
								totals.unansweredHeld += 1;
								if (addable.has(ref.saleorProductId))
									failures.push(`${where}: ${ref.saleorProductId} addable with a question open`);
							}
						}
						if (failures.length > 50) break;
					}
				}
			}
		}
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
