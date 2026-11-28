import { categorySegment, mappedCategoryFor } from "@/config/category-routes";
import { catalogLanguageForMarket } from "./language";
import { catalogRedirectTarget } from "./redirects";

/**
 * Where a category URL spelled the other way lives, or `null` when it is already canonical.
 *
 * Two spellings reach the same page in a foreign market, and only one of them may answer:
 *
 *   `/cz/stresne-nosice/skoda/octavia`   the Slovak root, which every link used to build
 *   `/cz/stresni-nosice/skoda/octavia`   the Czech root CFM publishes the page under
 *
 * The first is answered with a 301 to the second, for every path. That includes a page the Czech
 * catalogue itself publishes under the Slovak root (a vehicle page that has no Czech text yet): the
 * route finds it under the Czech spelling too (`resolveVehiclePath`), so the market's address is the
 * one that answers. Until 2026-11-28 three such pages (`borrowed-routes.json`, RELEASE-4) kept the
 * Slovak address abroad and pulled the Czech spelling over to it: Legacy Kombi BH ended on
 * `/it/stresne-nosice/subaru/legacy-kombi/bh` in Italy, next to 754 pages of the same kind served
 * at `/it/barre-portatutto/…`.
 *
 * `rest` is the normalized path after the market, split into segments. The result is
 * market-relative. A target that is itself a retired page is resolved through the redirect
 * table first, so nothing is sent through two hops.
 *
 * Slovakia never aliases: its segment IS the base slug. And a segment from another language
 * (`/cz/dachtraeger`) is not recognised at all — that is not a URL this market has.
 */
export function categoryAliasTarget(market: string, rest: readonly string[]): string | null {
	const language = catalogLanguageForMarket(market);
	if (!language || rest.length === 0) return null;

	const first = rest[0]!;
	const category = mappedCategoryFor(market, first);
	if (!category) return null;

	const segment = categorySegment(market, category.baseSlug);
	if (!segment || segment === category.baseSlug) return null;

	const tail = rest.slice(1);
	const localizedPath = "/" + [segment, ...tail].join("/");

	if (first !== category.baseSlug) return null; // the market's own spelling is canonical
	const retired = catalogRedirectTarget(market, localizedPath);
	if (!retired) return localizedPath;
	// The table writes a replacement as the artifact does, under the Slovak root for a page with no text in
	// this language (TQ → `/stresne-nosice/hyundai/h-1-van/a1` abroad): spelled the market's way here too.
	// One level only: a target is never itself retired (`redirects.ts`).
	const [targetFirst, ...targetTail] = retired.split("/").filter(Boolean);
	return targetFirst === category.baseSlug ? "/" + [segment, ...targetTail].join("/") : retired;
}

/**
 * A catalogue path in the spelling this market publishes it under: where the proxy's 301 would
 * send it (`categoryAliasTarget`), or the path itself when it is already canonical or is not a
 * catalogue path at all. Query and fragment are kept; a leading market segment is kept too.
 *
 * For the links the storefront builds, so they point AT the page instead of through a redirect.
 * CFM's copy links other vehicles by their Slovak path in every language, and the fitment tree
 * falls back to that path for a node with no page of its own: `/de/dachtraeger/opel` linked its
 * twenty models a second time as `/de/stresne-nosice/opel/…`, and the site sent itself 4 418
 * such 301s in one day (2026-09-25).
 */
export function canonicalCatalogPath(market: string, path: string): string {
	const cut = path.search(/[?#]/);
	const pathname = cut === -1 ? path : path.slice(0, cut);
	const suffix = cut === -1 ? "" : path.slice(cut);
	const segments = pathname.split("/").filter(Boolean);
	const prefixed = segments[0] === market;
	const target = categoryAliasTarget(market, prefixed ? segments.slice(1) : segments);
	if (!target) return path;
	return `${prefixed ? `/${market}` : ""}${target}${suffix}`;
}
