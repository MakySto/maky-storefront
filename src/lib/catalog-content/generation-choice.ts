/**
 * What a shopper needs to recognise their generation of a model without knowing its code: the years it was
 * built, its body and the roof its sets are made for. All of it is CFM's data, nothing is read out of a name.
 *
 * Two generations are often built in the same calendar year (the Audi A6 Avant C8 and FN in 2025; true of 288
 * of the 341 models with more than one generation, 2026-12-22). A year alone does not separate them, so
 * nothing here picks one: every generation built that year stays on offer.
 *
 * Pure: the page builds the choices, the picker in the browser asks the same questions of them.
 */
import type { BodyType, FitmentDataset, RoofType, VehicleGeneration } from "@/lib/fitment/contract";
import { ROOF_GROUP_ORDER } from "@/lib/fitment/offer-fit";
import { yearsOnOffer } from "@/lib/fitment/vehicle-view";
import { type CatalogNode, type CatalogTree, nodeLabel } from "./tree";

type Built = Pick<VehicleGeneration, "productionYearFrom" | "productionYearTo" | "qualifiers">;

export interface GenerationChoice {
	readonly id: string;
	/** The generation's page, without parameters. `null` where this market has no page for it (yet). */
	readonly href: string | null;
	/** Its own name beside the model's: without years (they are said apart), empty when it has none of its own. */
	readonly name: string;
	readonly from: number;
	/** `null` while it is still built. */
	readonly to: number | null;
	/** Only when the generation has exactly one. */
	readonly body: BodyType | null;
	/** The roofs its sets are made for, in the listing's order. */
	readonly roofs: readonly RoofType[];
	/** The years of it the shop has a set for: the ones its own page offers to narrow to. */
	readonly years: readonly number[];
}

/** The generations of one model, newest first. `lastYear` is the last one a generation still built is asked about. */
export function generationChoices(
	tree: Pick<CatalogTree, "applicationsOf">,
	nodes: readonly CatalogNode[],
	dataset: Pick<FitmentDataset, "models" | "generations">,
	lastYear: number,
	hrefOf: (node: CatalogNode) => string | null,
): GenerationChoice[] {
	const byId = new Map(dataset.generations.map((generation) => [generation.id, generation]));
	const modelName = new Map(dataset.models.map(({ id, name }) => [id, name]));
	const choices = nodes.flatMap((node): GenerationChoice[] => {
		const generation = byId.get(node.vehicleId);
		if (!generation) return [];
		const { productionYearFrom: from, productionYearTo: to } = generation;
		const applications = tree.applicationsOf.get(node.vehicleId) ?? [];
		const roofs = applications.flatMap((application) =>
			application.negative ? [] : application.qualifiers.roofTypes ?? [],
		);
		return [
			{
				id: node.vehicleId,
				href: hrefOf(node),
				// CFM names some generations after their model ("E-Class Kombi" of the E-Class Kombi).
				name: generation.name === modelName.get(generation.modelId) ? "" : withoutYears(nodeLabel(node)),
				from,
				to,
				body: onlyBody([generation]),
				roofs: ROOF_GROUP_ORDER.filter((roof) => roofs.includes(roof)),
				years: yearsOnOffer(applications, { from, to }, lastYear - 1),
			},
		];
	});
	return choices.sort(
		(a, b) =>
			b.from - a.from || (b.to ?? Infinity) - (a.to ?? Infinity) || a.name.localeCompare(b.name, "sk"),
	);
}

function onlyBody(generations: readonly Pick<Built, "qualifiers">[]): BodyType | null {
	const bodies = new Set(generations.flatMap(({ qualifiers }) => qualifiers?.bodyTypes ?? []));
	return bodies.size === 1 ? [...bodies][0]! : null;
}

/** When a model was built and in which body, over all its generations, for a card that leads to it. */
export function modelFacts(
	generations: readonly Built[],
): Pick<GenerationChoice, "from" | "to" | "body"> | null {
	if (generations.length === 0) return null;
	const ends = generations.map(({ productionYearTo }) => productionYearTo);
	return {
		from: Math.min(...generations.map(({ productionYearFrom }) => productionYearFrom)),
		to: ends.includes(null) ? null : Math.max(...ends.map(Number)),
		body: onlyBody(generations),
	};
}

/** "JY (2013 – 2021)" is "JY" and "1991-2000" is nothing: some of CFM's names carry the years. */
function withoutYears(name: string): string {
	return name
		.replace(/\s*\([^()]*\b(?:19|20)\d{2}\b[^()]*\)/g, "")
		.replace(/^\s*(?:19|20)\d{2}\s*[-–—]\s*(?:(?:19|20)\d{2})?\s*$/, "")
		.trim();
}

/** "A6 Avant FN"; and "300 C (LX)", not "300 C 300 C (LX)", for a generation named after its model. */
export function generationTitle(model: string, name: string): string {
	if (!name) return model;
	const repeats =
		name.toLocaleLowerCase().startsWith(model.toLocaleLowerCase()) &&
		!/^[\p{L}\p{N}]/u.test(name.slice(model.length));
	return repeats ? name : `${model} ${name}`;
}

type Span = Pick<GenerationChoice, "from" | "to">;

export function builtIn(choice: Span, year: number): boolean {
	return choice.from <= year && (choice.to === null || year <= choice.to);
}

/** Every year one of the generations was built in, newest first; `lastYear` ends the ones still built. */
export function yearsBuilt(choices: readonly Span[], lastYear: number): number[] {
	const years = new Set<number>();
	for (const { from, to } of choices)
		for (let year = from; year <= (to ?? lastYear); year += 1) years.add(year);
	return [...years].sort((a, b) => b - a);
}

/**
 * The generations a car of this generation can be mistaken for: built in its first or in its last year.
 * `year` is the one they share.
 */
export function neighboursOf<T extends Span & { readonly id: string }>(
	choices: readonly T[],
	id: string,
): { choice: T; year: number }[] {
	const own = choices.find((choice) => choice.id === id);
	if (!own) return [];
	return choices.flatMap((choice) => {
		if (choice.id === id) return [];
		const year = [own.to, own.from].find((edge) => edge !== null && builtIn(choice, edge));
		return year == null ? [] : [{ choice, year }];
	});
}
