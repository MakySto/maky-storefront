import { isPubliclyVisible } from "./publication";
import { catalogRedirectTarget } from "./redirects";
import { type CatalogTree } from "./tree";

/**
 * Whether a link in CFM's copy may stay a link on a vehicle page of `market`. A refused link keeps
 * its words and loses its anchor (`content-blocks.tsx`).
 *
 * Refused:
 * - a retired path of the redirect table. Following it would land somewhere the words do not
 *   describe: the Legacy Kombi and H-1 Van model pages link to the BP and TQ generations CFM retired,
 *   in nine languages (RELEASE-4 corrected only the Slovak copy);
 * - a page of the export whose vehicle the fitment dataset no longer has (`tree.orphanPages`). Such a
 *   page never renders: it is a redirect when the dataset names a successor and a not-found otherwise.
 *   Release 3.1.0-full-20261219.5: the Multivan page and the T5 and T6 pages link to T7, the A4 Allroad
 *   B8 and B9 pages to C5, and all three answered 404 (2026-12-19);
 * - a page that is known and withheld (`/stresne-nosice/lynk-co/01` on the 2026-09-12 delivery).
 *
 * Any other path is left alone: this exists to catch pages known not to render, not to police every
 * href in the copy. Visibility, not indexability, is the test: a page kept out of the index is still a
 * page a visitor may follow.
 */
export function copyLinkable(
	tree: Pick<CatalogTree, "byUrlPath" | "orphanPages">,
	market: string,
): (urlPath: string) => boolean {
	return (urlPath) => {
		if (catalogRedirectTarget(market, urlPath)) return false;
		if (tree.orphanPages.has(urlPath)) return false;
		const target = tree.byUrlPath.get(urlPath);
		return !target?.page || isPubliclyVisible(target.page);
	};
}
