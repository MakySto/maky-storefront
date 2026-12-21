/**
 * What a shopper needs to recognise their generation of a model without knowing its code: the years it was
 * built, its body and the roof its sets are made for. All of it is CFM's data, nothing is read out of a name.
 *
 * Two generations are often built in the same calendar year (the Audi A6 Avant C8 and FN in 2025). A year alone
 * does not separate them, so nothing here picks one: every generation built that year stays on offer.
 *
 * Pure: the page builds the choices, the picker in the browser asks the same questions of them.
 */
import type { BodyType, RoofType, VehicleGeneration } from "@/lib/fitment/contract";
import { ROOF_GROUP_ORDER } from "@/lib/fitment/offer-fit";
import { type CatalogNode, type CatalogTree, nodeLabel } from "./tree";

export interface GenerationChoice {
	readonly id: string;
	/** The generation's page, without parameters. */
	readonly href: string;
	readonly name: string;
	readonly from: number;
	/** `null` while it is still built. */
	readonly to: number | null;
	/** Only when the generation has exactly one. */
	readonly body: BodyType | null;
	/** The roofs its sets are made for, in the listing's order. */
	readonly roofs: readonly RoofType[];
}

/** Newest first. A generation without a first year cannot be recognised by its years and gives `null` for all. */
export function generationChoices(
	tree: Pick<CatalogTree, "applicationsOf">,
	nodes: readonly CatalogNode[],
	generations: readonly Pick<VehicleGeneration, "id" | "qualifiers">[],
	hrefOf: (node: CatalogNode) => string,
): GenerationChoice[] | null {
	const bodies = new Map(generations.map(({ id, qualifiers }) => [id, qualifiers?.bodyTypes]));
	const choices: GenerationChoice[] = [];
	for (const node of nodes) {
		if (node.kind !== "generation" || node.productionYearFrom === undefined) return null;
		const roofs = (tree.applicationsOf.get(node.vehicleId) ?? []).flatMap((application) =>
			application.negative ? [] : application.qualifiers.roofTypes ?? [],
		);
		const body = bodies.get(node.vehicleId);
		choices.push({
			id: node.vehicleId,
			href: hrefOf(node),
			name: nodeLabel(node),
			from: node.productionYearFrom,
			to: node.productionYearTo ?? null,
			body: body?.length === 1 ? body[0]! : null,
			roofs: ROOF_GROUP_ORDER.filter((roof) => roofs.includes(roof)),
		});
	}
	return choices.sort(
		(a, b) =>
			b.from - a.from || (b.to ?? Infinity) - (a.to ?? Infinity) || a.name.localeCompare(b.name, "sk"),
	);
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

/** The newest year two or more generations were built in, or `null` where they follow one another cleanly. */
export function newestSharedYear(choices: readonly Span[]): number | null {
	const starts = [...new Set(choices.map(({ from }) => from))].sort((a, b) => b - a);
	return starts.find((year) => choices.filter((choice) => builtIn(choice, year)).length > 1) ?? null;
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
