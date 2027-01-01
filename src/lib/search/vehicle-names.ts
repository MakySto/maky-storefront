import "server-only";

import { isPubliclyVisible } from "@/lib/catalog-content/publication";
import { REVERSE_MAP } from "@/lib/channel-map";
import { catalogLanguageForChannel, loadCatalogView } from "@/lib/catalog-content/resolve";
import type { CatalogNode, CatalogTree } from "@/lib/catalog-content/tree";
import { vehiclePageHref, vehiclePageHrefFromTree } from "@/lib/catalog-content/vehicle-href";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { fullVehicleName, generationSuffix } from "@/lib/fitment/vehicle-name";
import type { VehicleIntent, VehicleNames } from "./vehicle-intent";

/**
 * The cars a search can name in one market, and the pages a named car is answered with.
 *
 * The names are the catalogue tree's (the vehicle pages' own, in the market's language) beside the
 * fitment dataset's, so "3 Series" and "Rad 3" both name the car. Only a car the tree holds is
 * listed: a search must not recognise a car it has no page to send the customer to.
 */

export interface VehicleCatalog {
	readonly names: VehicleNames;
	readonly tree: CatalogTree;
}

/**
 * By the dataset this process holds and the catalogue file the tree was built from: the names are
 * cut into words once per pair, not per search.
 *
 * The file and not the language: the names are the tree's, and two markets that read one language
 * can be served different files (Germany and Austria, once they are published apart), as can one
 * market before and after a catalogue release. Keyed by language alone, the second would be
 * answered with the first one's cars.
 */
const KEPT = new WeakMap<object, Map<string, VehicleNames>>();

/** More than the twelve markets hold at once; older files of a market are let go. */
const KEPT_PER_DATASET = 32;

export async function readVehicleCatalog(channel: string): Promise<VehicleCatalog | null> {
	const language = catalogLanguageForChannel(channel);
	if (!language) return null;
	const [view, fitment] = await Promise.all([
		loadCatalogView(language, REVERSE_MAP[channel] ?? channel),
		loadFitmentDataset(),
	]);
	const dataset = fitment.dataset;
	if (!view.ready || !dataset) return null;
	const { tree } = view;

	let byFile = KEPT.get(dataset);
	if (!byFile) {
		byFile = new Map();
		KEPT.set(dataset, byFile);
	}
	// Without a digest (a source that reports none) the names are built for this search only.
	const file = view.status.sha256 ? `${language}:${view.status.sha256}` : null;
	let names = file ? byFile.get(file) : undefined;
	if (!names) {
		const alt = (node: { name: string; displayNames?: Partial<Record<string, string>> }, shown: string) =>
			[node.name, node.displayNames?.[language]].filter(
				(name): name is string => typeof name === "string" && name.length > 0 && name !== shown,
			);
		names = {
			makes: dataset.makes.flatMap((make) => {
				const node = tree.byVehicleId.get(make.id);
				return node ? [{ id: make.id, name: node.name, altNames: alt(make, node.name) }] : [];
			}),
			models: dataset.models.flatMap((model) => {
				const node = tree.byVehicleId.get(model.id);
				return node
					? [{ id: model.id, makeId: model.makeId, name: node.name, altNames: alt(model, node.name) }]
					: [];
			}),
			generations: dataset.generations.flatMap((generation) => {
				const node = tree.byVehicleId.get(generation.id);
				return node
					? [
							{
								id: generation.id,
								modelId: generation.modelId,
								name: generation.name,
								yearFrom: generation.productionYearFrom ?? null,
								yearTo: generation.productionYearTo ?? null,
							},
						]
					: [];
			}),
		};
		if (file) {
			if (byFile.size >= KEPT_PER_DATASET) byFile.delete(byFile.keys().next().value!);
			byFile.set(file, names);
		}
	}
	return { names, tree };
}

export interface VehicleLink {
	readonly id: string;
	readonly label: string;
	readonly href: string;
	/** "2013–2020", "2019+": a generation's years of production. */
	readonly years?: string;
}

export interface VehicleShortcut {
	readonly id: string;
	readonly kind: "model" | "make";
	/** "Škoda Octavia", "Škoda". */
	readonly title: string;
	/** The car's own page, where its sets are chosen. */
	readonly href: string;
	/** The generations the words narrowed it to, or all of the model's; newest first. */
	readonly generations: readonly VehicleLink[];
	/** Sister models the words also fit ("Octavia Combi" for "octavia"). */
	readonly related: readonly VehicleLink[];
}

const MAX_SHORTCUTS = 2;
const MAX_GENERATIONS = 8;
const MAX_RELATED = 6;

function yearsOf(node: CatalogNode): string | undefined {
	if (!node.productionYearFrom) return undefined;
	return `${node.productionYearFrom}${node.productionYearTo ? `–${node.productionYearTo}` : "+"}`;
}

function makeOf(model: CatalogNode, tree: CatalogTree): string | undefined {
	return model.parentId ? tree.byVehicleId.get(model.parentId)?.name : undefined;
}

function modelTitle(model: CatalogNode, tree: CatalogTree): string {
	return fullVehicleName(makeOf(model, tree), model.name);
}

/** A shortcut is a choice of vehicle, never a claim that one particular set fits.
 * Skip a generation guess if multiple generations span a year.
 */
export function vehicleSuggestions(channel: string, intent: VehicleIntent, tree: CatalogTree) {
	const out: { label: string; href: string }[] = [];
	for (const match of intent.models.slice(0, MAX_SHORTCUTS)) {
		const model = tree.byVehicleId.get(match.modelId);
		if (!model) continue;
		const generation =
			match.generationIds.length === 1 ? tree.byVehicleId.get(match.generationIds[0]!) : null;
		const specific = generation && vehiclePageHrefFromTree(channel, generation.vehicleId, tree);
		const href = specific || vehiclePageHrefFromTree(channel, model.vehicleId, tree);
		if (!href) continue;
		const name = modelTitle(model, tree);
		// "Abarth 500 · 2008–2016": a generation named after its model is not said again.
		const label =
			generation && specific
				? [name, generationSuffix(makeOf(model, tree), model.name, generation.name), yearsOf(generation)]
						.filter(Boolean)
						.join(" · ")
				: name;
		out.push({ label, href });
	}
	for (const id of intent.makeIds.slice(0, MAX_SHORTCUTS - out.length)) {
		const make = tree.byVehicleId.get(id);
		const href = vehiclePageHrefFromTree(channel, id, tree);
		if (make && href) out.push({ label: make.name, href });
	}
	return out;
}

/**
 * The pages a recognised car is answered with. Every link is one the vehicle pages would render
 * themselves (`vehiclePageHref`): a car whose page this market does not serve gives no shortcut.
 */
export async function vehicleShortcuts(
	channel: string,
	intent: VehicleIntent,
	tree: CatalogTree,
): Promise<VehicleShortcut[]> {
	const out: VehicleShortcut[] = [];
	const linkTo = async (node: CatalogNode, label: string): Promise<VehicleLink | null> => {
		if (!node.page || !isPubliclyVisible(node.page)) return null;
		const href = await vehiclePageHref(channel, node.vehicleId);
		return href ? { id: node.vehicleId, label, href, years: yearsOf(node) } : null;
	};

	for (const match of intent.models.slice(0, MAX_SHORTCUTS)) {
		const model = tree.byVehicleId.get(match.modelId);
		if (!model) continue;
		const own = await linkTo(model, modelTitle(model, tree));
		const wanted = new Set(match.generationIds);
		const candidates = (tree.childrenOf.get(model.vehicleId) ?? [])
			.filter((node) => node.kind === "generation" && (wanted.size === 0 || wanted.has(node.vehicleId)))
			.sort((a, b) => (b.productionYearFrom ?? 0) - (a.productionYearFrom ?? 0));
		const generations = (
			await Promise.all(candidates.slice(0, MAX_GENERATIONS).map((node) => linkTo(node, node.name)))
		).filter((link): link is VehicleLink => link !== null);
		const href = own?.href ?? generations[0]?.href;
		if (!href) continue;

		const related =
			out.length === 0
				? (
						await Promise.all(
							intent.relatedModelIds.slice(0, MAX_RELATED).map((id) => {
								const node = tree.byVehicleId.get(id);
								return node ? linkTo(node, modelTitle(node, tree)) : null;
							}),
						)
					).filter((link): link is VehicleLink => link !== null)
				: [];
		out.push({
			id: model.vehicleId,
			kind: "model",
			title: modelTitle(model, tree),
			href,
			generations,
			related,
		});
	}

	for (const makeId of intent.makeIds.slice(0, MAX_SHORTCUTS - out.length)) {
		const make = tree.byVehicleId.get(makeId);
		const own = make ? await linkTo(make, make.name) : null;
		if (make && own) {
			out.push({ id: makeId, kind: "make", title: make.name, href: own.href, generations: [], related: [] });
		}
	}
	return out;
}
