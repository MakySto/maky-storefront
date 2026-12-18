import "server-only";

import { cache } from "react";
import { mappedCategoryFor } from "@/config/category-routes";
import { type FitmentDataset } from "@/lib/fitment/contract";
import { type CatalogContentSnapshot } from "./contract";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { type CatalogContentStatus, loadCatalogContent } from "./snapshot";
import { type CatalogNode, type CatalogTree, buildCatalogTree } from "./tree";

// The market → language mapping lives in `./language` so the proxy can use it without
// `server-only`. Re-exported so the routes keep importing it from here.
export { catalogLanguageForChannel, catalogLanguageForMarket } from "./language";

/**
 * One assembled view of the catalogue, built once per request per language and shared.
 *
 * Building the tree walks 1 475 nodes and 1 102 applications. That is cheap once and
 * wasteful per component, so it is wrapped in React `cache()` and sits on top of the
 * two loaders, which have their own cross-request memos.
 */
export type CatalogView =
	| { readonly ready: true; readonly tree: CatalogTree; readonly status: CatalogContentStatus }
	| { readonly ready: false; readonly reason: string; readonly status: CatalogContentStatus };

// Autocomplete requests have separate React caches. Reuse only the read-only tree
// built from these exact two input objects. A release replacing either one misses
// immediately, and old inputs can be collected without an expiry policy.
const assembled = new WeakMap<CatalogContentSnapshot, WeakMap<FitmentDataset, CatalogTree>>();
function catalogTree(snapshot: CatalogContentSnapshot, dataset: FitmentDataset | null) {
	if (!dataset) return buildCatalogTree(snapshot, null);
	let trees = assembled.get(snapshot);
	if (!trees) {
		trees = new WeakMap();
		assembled.set(snapshot, trees);
	}
	let tree = trees.get(dataset);
	if (!tree) {
		tree = buildCatalogTree(snapshot, dataset);
		trees.set(dataset, tree);
	}
	return tree;
}

/**
 * `market` is the target the content is read for (`de`, `at`) and selects the file when the process
 * follows a release manifest; see `loadCatalogContent`. Every caller that knows its market passes it,
 * and `release-call-sites.test.ts` fails the build when one does not.
 */
export const loadCatalogView = cache(async function loadCatalogView(
	language: string,
	market?: string,
): Promise<CatalogView> {
	const [content, fitment] = await Promise.all([loadCatalogContent(language, market), loadFitmentDataset()]);

	if (!content.snapshot) {
		return {
			ready: false,
			reason: content.status.unavailableReason ?? "no content snapshot",
			status: content.status,
		};
	}

	// A missing fitment dataset does not fail the view — it EMPTIES it. Every node in the
	// tree comes from the fitment artifact (`tree.ts`), so without one no vehicle page
	// resolves, no tile renders and the sitemap lists none: a probe on 2026-09-15 built a
	// tree of zero nodes. Admitting content-only pages is not the remedy. A page CFM retired
	// has exactly that shape, and it must answer through its redirect, not render.
	return { ready: true, tree: catalogTree(content.snapshot, fitment.dataset), status: content.status };
});

/**
 * `("stresne-nosice", ["bmw"])` -> `/stresne-nosice/bmw`.
 *
 * The category slug is a parameter rather than a constant, and the result is only
 * ever LOOKED UP — never trusted. A path the snapshot does not contain does not
 * resolve, so `/sk/stresne-boxy/bmw` cannot borrow a roof-rack page, and a second
 * assortment needs no new route.
 */
export function vehiclePathFromSegments(categorySlug: string, segments: readonly string[]): string {
	return `/${categorySlug}/${segments.join("/")}`;
}

export interface ResolvedCatalogPage {
	readonly node: CatalogNode;
	readonly tree: CatalogTree;
}

/**
 * Find the node for a public path, or `null`.
 *
 * Lookup is by `urlPath` because that is what the visitor typed — which is a different
 * job from JOINING the two artifacts, where only `vehicleId` is allowed.
 *
 * `urlPath` is localized per language — `/stresni-nosice/bmw` in `cs`, `/roof-racks/bmw` in
 * `en` — and the proxy carries the segment the visitor used onto this route unchanged, so
 * `categorySlug` here is `stresni-nosice` for `/cz/stresni-nosice/bmw` and `stresne-nosice` for
 * the pages a foreign artifact still publishes under the Slovak root. The lookup is literal first;
 * given the channel, a page published under the Slovak root also answers to the market's own spelling
 * (`slovakRootPage`), which is the address every link to it carries.
 */
export function resolveVehiclePath(
	tree: CatalogTree,
	categorySlug: string,
	segments: readonly string[],
	channel?: string,
): CatalogNode | null {
	if (segments.length === 0 || segments.length > 3) return null;
	const literal = tree.byUrlPath.get(vehiclePathFromSegments(categorySlug, segments));
	if (literal || !channel) return literal ?? null;
	return slovakRootPage(tree, categorySlug, segments, channel);
}

/**
 * A page this market's catalogue publishes under the SLOVAK root, asked for in the market's own spelling:
 * `/it/barre-portatutto/audi/q7/4m` for the Italian artifact's `/stresne-nosice/audi/q7/4m`.
 *
 * CFM writes a new vehicle page in Slovak first and publishes it in every foreign artifact at the Slovak
 * path until it has a translation. Every link the shop builds spells such a page with the market's root
 * (`canonicalCatalogPath`), and the proxy sends the Slovak spelling there with a 301. Before 2026-11-28 the
 * three pages of a hand-made list from the 2026-09-15 release (`borrowed-routes.json`) kept the Slovak
 * address instead and every other one had none. By 2026-11-28 the foreign artifacts held 754 such pages, every one of them a 404 under both spellings
 * while its breadcrumb, its "Určené pre" box and its model's tiles linked to it (Audi Q7 4M in `it`).
 *
 * So the market's spelling serves every such page, and no release needs a list. Only a page the artifact really holds at that path is accepted: a vehicle with no page in this
 * language also sits in the tree under the Slovak path (the fitment dataset's), and it stays a 404.
 */
function slovakRootPage(
	tree: CatalogTree,
	categorySlug: string,
	segments: readonly string[],
	channel: string,
): CatalogNode | null {
	const category = mappedCategoryFor(channel, categorySlug);
	if (!category || category.baseSlug === categorySlug) return null;
	const basePath = vehiclePathFromSegments(category.baseSlug, segments);
	const node = tree.byUrlPath.get(basePath);
	return node?.page && node.page.urlPath === basePath ? node : null;
}
