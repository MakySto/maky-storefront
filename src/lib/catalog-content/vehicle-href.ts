import "server-only";

import { REVERSE_MAP, marketHref } from "@/lib/channel-map";
import type { CatalogTree } from "./tree";
import { canonicalCatalogPath } from "./category-aliases";
import { isPubliclyVisible } from "./publication";
import { catalogRedirectTarget } from "./redirects";
import { catalogLanguageForChannel, loadCatalogView } from "./resolve";

/**
 * The public page of one vehicle (`veh:gn:…`) in this market, or `null` when the market does not
 * serve one — no catalogue language, no snapshot, no page in this language, a page held back, or
 * one CFM retired into a redirect.
 *
 * The same rules the vehicle pages apply to their own tiles and breadcrumbs
 * (`categories/[slug]/[...vehicle]/page.tsx`): joined on the vehicle id, never on a URL rebuilt
 * from names, and never a link to a page this application would refuse to render.
 */
export async function vehiclePageHref(channel: string, vehicleId: string): Promise<string | null> {
	const language = catalogLanguageForChannel(channel);
	if (!language) return null;
	const market = REVERSE_MAP[channel] ?? channel;
	const view = await loadCatalogView(language, market);
	if (!view.ready) return null;
	return vehiclePageHrefFromTree(channel, vehicleId, view.tree);
}

/** No second catalogue read when a search has already resolved its market's tree. */
export function vehiclePageHrefFromTree(
	channel: string,
	vehicleId: string,
	tree: CatalogTree,
): string | null {
	const market = REVERSE_MAP[channel] ?? channel;
	const node = tree.byVehicleId.get(vehicleId);
	if (!node?.page || !isPubliclyVisible(node.page)) return null;
	if (catalogRedirectTarget(market, node.urlPath)) return null;
	return marketHref(channel, canonicalCatalogPath(market, node.urlPath));
}
