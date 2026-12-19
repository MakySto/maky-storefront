/**
 * What a vehicle page may say and do for each set once its ADDRESS names a car.
 *
 * The page lists a generation (`/sk/stresne-nosice/volkswagen/polo/6r`), and its address can name the
 * car further (`?year=2012&roof=naked-roof&doors=3`, `vehicle-view.ts`). Until 2026-12-19 the card's
 * one-click add opened as soon as the address named a roof: the doors, the glass roof and the rest of
 * the selector's answers never reached the page, and a shopper who said "three doors" could put any of
 * the 30 Polo 6R sets in the cart, 22 of them made for five doors or for a car without a glass roof.
 *
 * The rule now is the cart's own: a card adds to the cart only when the resolver, asked about THIS set
 * and THIS variant for the WHOLE selection the address names, returns an answer the cart action would
 * accept (`isFitmentPurchasable`, as `cart-actions.ts`). One function decides, so the card and the cart
 * cannot disagree. Anything short of that (no year, no roof, an unanswered door or glass-roof question,
 * a held row, a stale dataset) leaves the card a link to the set's page, where the product page asks.
 *
 * Pure and free of `server-only`: the page and the whole-catalogue check
 * (`vehicle-page.check.test.ts`) share it.
 */

import {
	GLASS_ROOF_VALUES,
	ROOF_HEIGHT_VALUES,
	isFitmentPurchasable,
	type FitmentApplication,
	type FitmentCondition,
	type FitmentDataset,
	type FitmentVerdict,
	type RoofType,
	type VehicleSelection,
} from "./contract";
import { resolveFitment } from "./resolve";
import { variantAsked } from "./selector-plan";
import { monthCaveatOf, type MonthCaveat } from "./month-caveat";
import { type VehicleView } from "./vehicle-view";
import {
	resolveQualifier,
	resolveRoofAnswer,
	resolveVariantAnswer,
	roofOptionsFor,
} from "@/lib/garage/selection";

type Generation = FitmentDataset["generations"][number];

const settled = <T>(value: T | "invalid" | undefined): T | undefined =>
	value === "invalid" ? undefined : value;

/**
 * The address's answers as THIS generation reads them, by the rules the garage stores a car by
 * (`garage/selection.ts`): a body or a number of doors the generation has only one of is filled in, an
 * answer the generation does not ask or cannot have is dropped, and a glass roof or roof height is kept
 * only where the selector asks it. Nothing is guessed: an unanswered question stays unanswered.
 *
 * The roof and the year are left as the address has them: the list shows a roof the address names even
 * when it has no set, and says so.
 */
export function settleView(
	dataset: Pick<FitmentDataset, "applications" | "generations"> | null,
	generationId: string,
	view: VehicleView,
): VehicleView {
	const generation = dataset?.generations.find((g) => g.id === generationId);
	const bare: VehicleView = {
		...view,
		doors: undefined,
		bodyType: undefined,
		glassRoof: undefined,
		roofHeight: undefined,
	};
	if (!dataset || !generation) return bare;
	const q = generation.qualifiers ?? {};
	const subject = { id: generation.id, glassRoof: q.glassRoof, roofHeight: q.roofHeight };
	return {
		...bare,
		doors: settled(resolveQualifier(q.doors, view.doors)),
		bodyType: settled(resolveQualifier(q.bodyTypes, view.bodyType)),
		glassRoof: settled(
			resolveVariantAnswer(
				variantAsked(dataset.applications, subject, "glassRoof"),
				GLASS_ROOF_VALUES,
				view.glassRoof,
			),
		),
		roofHeight: settled(
			resolveVariantAnswer(
				variantAsked(dataset.applications, subject, "roofHeight"),
				ROOF_HEIGHT_VALUES,
				view.roofHeight,
			),
		),
		manufactureMonth: view.year !== null ? view.manufactureMonth : undefined,
	};
}

/**
 * The view the page's links carry on: the settled answers, but only those the address itself gave. A body
 * or a number of doors the generation settles by itself is not written into every link of the page.
 */
export function addressView(settledView: VehicleView, asked: VehicleView): VehicleView {
	return {
		...settledView,
		doors: asked.doors !== undefined ? settledView.doors : undefined,
		bodyType: asked.bodyType ? settledView.bodyType : undefined,
	};
}

/**
 * The car the address names, as the resolver takes it: null without a year (a page that names no year
 * names no car). The roof is the address's, and only a roof the selector could have offered this
 * generation; never filled in, also on a page with one roof (`garage/selection.ts`).
 */
export function pageSelection(
	dataset: Pick<FitmentDataset, "applications" | "generations" | "models"> | null,
	generationId: string,
	view: VehicleView,
): VehicleSelection | null {
	if (!dataset || view.year === null) return null;
	const generation: Generation | undefined = dataset.generations.find((g) => g.id === generationId);
	const model = generation ? dataset.models.find((m) => m.id === generation.modelId) : undefined;
	if (!generation || !model) return null;
	const roof = view.roof
		? settled(resolveRoofAnswer(roofOptionsFor(dataset, generation), view.roof))
		: undefined;
	return {
		makeId: model.makeId,
		modelId: model.id,
		generationId: generation.id,
		year: view.year,
		...(view.manufactureMonth ? { manufactureMonth: view.manufactureMonth } : {}),
		...(roof ? { roofType: roof } : {}),
		...(view.bodyType ? { bodyType: view.bodyType } : {}),
		...(view.doors !== undefined ? { doors: view.doors } : {}),
		...(view.glassRoof ? { glassRoof: view.glassRoof } : {}),
		...(view.roofHeight ? { roofHeight: view.roofHeight } : {}),
	};
}

export type CardFit = {
	/** Whether the card may add to the cart itself. Only ever true on the resolver's word for the selection. */
	addable: boolean;
	/** The resolver's verdict for this set and the address's car; null when the address names no car. */
	verdict: FitmentVerdict | null;
	/**
	 * The mounting conditions the card prints. For a set the resolver matched: the conditions of the
	 * applications it matched through. Otherwise: only those every application of the set on this list
	 * (under the chosen roof) carries, so the card never states one application's restriction as the set's.
	 */
	conditions: FitmentCondition[];
	/** For `MAY_FIT_BY_MONTH` only: from which month (or until which) the set is valid. */
	monthCaveat?: MonthCaveat | null;
	/**
	 * The address names a car and a roof, and the resolver needs an answer the address does not give
	 * (doors, glass roof, body, roof height: "Neviem" or a link without them). The card says so and sends
	 * the shopper to the set's page. Not set for a missing roof: the roof links above the list ask that.
	 */
	needsAnswers?: boolean;
};

const conditionKey = (condition: FitmentCondition) =>
	JSON.stringify([
		condition.code,
		Object.entries(condition.text ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
	]);

function sharedConditions(applications: readonly FitmentApplication[]): FitmentCondition[] {
	if (applications.length === 0) return [];
	const [first, ...rest] = applications;
	return first!.conditions.filter((condition) => {
		const key = conditionKey(condition);
		return rest.every((application) => application.conditions.some((other) => conditionKey(other) === key));
	});
}

/**
 * The card of every offered set, keyed by Saleor product id.
 *
 * `applications` are the ones the page lists (already narrowed by the address: `applicationsForView`);
 * `offers` the exact variants Saleor answered with. The resolver is asked once per set, with the exact
 * variant, against the generation's own applications only (the same answer as against the whole
 * dataset: `resolveFitment` reads no other generation).
 */
export function cardFits(
	dataset: FitmentDataset | null,
	selection: VehicleSelection | null,
	applications: readonly FitmentApplication[],
	offers: readonly { saleorProductId: string; saleorVariantId: string }[],
	roof: RoofType | null,
	now?: number,
): Map<string, CardFit> {
	const fits = new Map<string, CardFit>();
	const scoped =
		dataset && selection
			? {
					...dataset,
					applications: dataset.applications.filter((a) => a.generationId === selection.generationId),
				}
			: null;
	for (const offer of offers) {
		const own = applications.filter(
			(application) =>
				!application.negative &&
				application.products.some((ref) => ref.saleorProductId === offer.saleorProductId) &&
				(!roof ||
					!application.qualifiers.roofTypes?.length ||
					application.qualifiers.roofTypes.includes(roof)),
		);
		if (!scoped || !selection) {
			fits.set(offer.saleorProductId, { addable: false, verdict: null, conditions: sharedConditions(own) });
			continue;
		}
		const result = resolveFitment(scoped, selection, {
			saleorProductId: offer.saleorProductId,
			saleorVariantId: offer.saleorVariantId,
			now,
		});
		const addable = isFitmentPurchasable({
			verdict: result.verdict,
			eligibility: result.product?.eligibility,
		});
		fits.set(offer.saleorProductId, {
			addable,
			verdict: result.verdict,
			conditions: result.matched.length > 0 ? result.conditions : sharedConditions(own),
			...(result.verdict === "MAY_FIT_BY_MONTH"
				? { monthCaveat: monthCaveatOf(result.matched, selection.year) }
				: {}),
			...(selection.roofType && result.reason === "qualifier-not-answered" ? { needsAnswers: true } : {}),
		});
	}
	return fits;
}
