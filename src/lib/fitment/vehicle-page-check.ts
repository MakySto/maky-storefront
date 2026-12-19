import { type FitmentApplication, type FitmentDataset, type RoofType } from "./contract";
import { offerFitsByProduct, roofsOf } from "./offer-fit";
import { uniqueProductRefs } from "./offers";
import { ABSENT_UNDER_PARTIAL_COVERAGE, resolveVehicleOutcome } from "./resolve";
import { variantAsked } from "./selector-plan";
import { cardFits, pageSelection, settleView } from "./vehicle-page-fit";
import { applicationsForView, yearsOnOffer, type VehicleView } from "./vehicle-view";

/**
 * Every vehicle page of a fitment dataset, for every car its selector can describe, against the resolver.
 * `vehicle-page.check.test.ts` runs it on a real CFM release (`pnpm check:vehicle-pages`).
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
 *
 * Asked at the moment the release was made (`generatedAt`): whether it is still young enough is
 * `isDatasetStale`'s question, and a check that read the real clock would go red on the day it ages out.
 */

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

/** One vehicle page as the route computes it, for `view` on the generation's own applications. */
export function vehiclePageOf(
	dataset: FitmentDataset,
	generationId: string,
	applications: FitmentApplication[],
	view: VehicleView,
	now = Date.parse(dataset.generatedAt),
) {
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

export type VehiclePageCheck = {
	readonly totals: {
		generations: number;
		pages: number;
		listed: number;
		addable: number;
		unansweredHeld: number;
	};
	/** At most 51: the first disagreements, each naming the page and the set. */
	readonly failures: readonly string[];
};

export function checkVehiclePages(dataset: FitmentDataset): VehiclePageCheck {
	const now = Date.parse(dataset.generatedAt);
	const currentYear = new Date(now).getUTCFullYear();
	const pageFor = (generationId: string, applications: FitmentApplication[], view: VehicleView) =>
		vehiclePageOf(dataset, generationId, applications, view, now);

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
	return { totals, failures };
}
