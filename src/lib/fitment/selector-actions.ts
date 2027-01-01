"use server";

/**
 * Step data for the vehicle selector.
 *
 * One action per step rather than shipping the tree to the browser. The fixture tree is
 * small; a real CFM tree is thousands of models, and a selector that only works because
 * the dataset happens to be small is a selector that breaks on the day the data arrives.
 *
 * It also keeps the boundary honest: the dataset can carry provenance, coverage notes and
 * internal identifiers that have no business in a page bundle. The browser gets exactly
 * the labels it is about to render.
 *
 * The ORDER is make → model → year of manufacture. The generation is derived from the
 * year and asked about only when the year lands in two of them; see `selector-plan.ts`
 * for why that distinction is the whole point.
 */

import { newestPicture, smallGenerationPicture, type VehiclePicture } from "@/lib/vehicle-media/released";

import { loadFitmentDataset } from "./provider";
import { type FitmentApplication, vehicleNodeName } from "./contract";
import {
	monthDecidesFor,
	resolveGenerationForYear,
	resolveSingleValued,
	roofChoicesOnOffer,
	setOnOfferInYear,
	variantAsked,
	yearsForModel,
	type GenerationCandidate,
} from "./selector-plan";
import { type SelectorQualifiers, type SelectorStep, EMPTY_STEP } from "./selector-types";

/**
 * Alphabetical, by the Slovak collation.
 *
 * The dataset arrives in CFM's own order, which is neither alphabetical nor meaningful to
 * a shopper. With the six-make pilot that did not matter; the full export has 62 makes and
 * the list opened on PORSCHE, BMW, FORTHING, FORD, NISSAN, JAECOO — someone looking for
 * ŠKODA has to read all of it. Models are sorted for the same reason, and with the same
 * collator: `localeCompare` under `sk` is what puts Š next to S instead of after Z, which
 * plain code-point order would do to half this catalogue.
 *
 * Years are already sorted, newest first, in `yearsForModel`.
 */
const COLLATOR = new Intl.Collator("sk", { sensitivity: "base", numeric: true });

function byName<T extends { name: string }>(items: T[]): T[] {
	return [...items].sort((a, b) => COLLATOR.compare(a.name, b.name));
}

export async function loadSelectorStep(input: {
	makeId?: string;
	modelId?: string;
	year?: number;
	/** Only sent back when the year was ambiguous and the shopper separated the two. */
	generationId?: string;
	/**
	 * The language the shopper reads (`sk`, `cs`…), so a make and a model carry the name CFM
	 * states for that language (`displayNames`) — and fall back to `name` where it states none.
	 * Absent, every name is the dataset's own `name`, exactly as before.
	 */
	language?: string;
	/** The market whose approved photos go with the step. Absent, the step is words only. */
	market?: string;
}): Promise<SelectorStep> {
	const { dataset, status } = await loadFitmentDataset();
	if (!dataset) return { ...EMPTY_STEP, isFixture: status.isFixture };

	const language = input.language;
	const makes = byName(dataset.makes.map((m) => ({ id: m.id, name: vehicleNodeName(m, language) })));
	const base = {
		makes,
		isFixture: status.isFixture,
		unavailable: false,
		models: null,
		years: null,
		generationCandidates: null,
		generation: null,
		qualifiers: null,
		monthDecides: false,
		pictures: null,
	} satisfies SelectorStep;

	const { market } = input;
	const pictureOf = ({ id }: { id: string }) =>
		market && language ? smallGenerationPicture(id, { market, language }) : null;

	const make = input.makeId ? dataset.makes.find((m) => m.id === input.makeId) : undefined;
	if (!make) return base;

	const models = byName(
		dataset.models
			.filter((m) => m.makeId === make.id)
			.map((m) => ({ id: m.id, name: vehicleNodeName(m, language) })),
	);

	const model = input.modelId ? dataset.models.find((m) => m.id === input.modelId) : undefined;
	// A stale modelId under a freshly chosen make must not leak through as a valid step.
	if (!model || model.makeId !== make.id) {
		const pictures = byId(models, ({ id }) =>
			newestPicture(
				dataset.generations.filter(({ modelId }) => modelId === id),
				pictureOf,
			),
		);
		return { ...base, models, pictures };
	}

	const generations = dataset.generations.filter((g) => g.modelId === model.id);
	const years = yearsForModel(generations);
	if (input.year === undefined) return { ...base, models, years };

	const resolution = resolveGenerationForYear(generations, input.year, language);
	if (resolution.kind === "none") return { ...base, models, years };

	let generation: GenerationCandidate;
	if (resolution.kind === "resolved") {
		generation = resolution.generation;
	} else {
		// The year names two generations. Until the shopper separates them we return the
		// candidates and nothing else — picking the first would be a coin toss dressed up
		// as an answer.
		const chosen = input.generationId
			? resolution.candidates.find((c) => c.id === input.generationId)
			: undefined;
		if (!chosen) {
			const { candidates } = resolution;
			return {
				...base,
				models,
				years,
				generationCandidates: candidates,
				pictures: byId(candidates, pictureOf),
			};
		}
		generation = chosen;
	}

	return {
		...base,
		models,
		years,
		generation,
		qualifiers: qualifiersFor(dataset.applications, generation, input.year),
		monthDecides: monthDecidesFor(dataset.applications, generation.id, input.year),
		pictures: byId([generation], pictureOf),
	};
}

/** The pictures of the cars that have one, or `null` when none of them has. */
function byId<T extends { id: string }>(
	cars: readonly T[],
	pictureOf: (car: T) => VehiclePicture | null,
): Record<string, VehiclePicture> | null {
	const found = cars.flatMap((car): [string, VehiclePicture][] => {
		const picture = pictureOf(car);
		return picture ? [[car.id, picture]] : [];
	});
	return found.length > 0 ? Object.fromEntries(found) : null;
}

function qualifiersFor(
	applications: FitmentApplication[],
	generation: GenerationCandidate,
	year: number,
): SelectorQualifiers {
	// The roof is never resolved by having one option, so it is never filled in and never
	// dropped — it is confirmed by the shopper every time. The options are the roofs a set is on
	// offer for in THIS year, not every roof the generation has a set for in some year: a Kuga of
	// 2024 was offered the raised rails that only the 2019 and 2020 cars have sets for.
	const roofTypes = roofChoicesOnOffer(applications, generation, year);
	const body = resolveSingleValued(generation.bodyTypes);
	const doors = resolveSingleValued(generation.doors);

	return {
		roofTypes: roofTypes.length > 0 ? roofTypes : null,
		noSetForYear: !setOnOfferInYear(applications, generation, year),
		bodyTypes: body.ask,
		doors: doors.ask,
		// Asked only where the dataset says this generation's sets differ in it; see `variantAsked`.
		glassRoof: variantAsked(applications, generation, "glassRoof"),
		roofHeight: variantAsked(applications, generation, "roofHeight"),
		resolved: {
			...(body.fill ? { bodyType: body.fill } : {}),
			...(doors.fill !== null ? { doors: doors.fill } : {}),
		},
	};
}
