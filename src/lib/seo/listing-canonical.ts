/**
 * The canonical address of one page of a listing (a category, a brand).
 *
 * Every page of a listing used to name the first page as its canonical. Google's guidance for paginated
 * listings is the opposite ("Don't use the first page of a paginated sequence as the canonical page",
 * "give each page its own canonical URL"): a page that points at another is read as a copy of it, and
 * the products it links to are left to the sitemap alone. Measured 2026-11-15: a category's first page
 * links 12 products, and page 2 pointed back at page 1.
 *
 * So a page reached by "next" is its own canonical, in exactly the form the pagination links have
 * (`?cursor=…&direction=next`). Everything else still points at the bare address:
 *
 * - a narrowed or re-ordered list (`sort`, `price`, `brand`, `vehicle`, `tyreSize`, …): the same
 *   products in another selection, never a page of its own;
 * - a page reached by "previous": it shows what a "next" page already shows under another address, and
 *   one of the two has to be the copy. Callers keep such a page out of the index and give it no canonical
 *   at all (`isBackwardPage`); this function still answers the bare address for it, for a caller that
 *   cannot do either.
 *
 * One exception: a selection that has a page of its own. The snow-chain shelf narrowed by a tyre size
 * shows what that size's page shows (`/snehove-retaze/205-60-r16`), so that page is its canonical, on
 * any page of the list and in any order. The caller says which page it is (`ownPage`,
 * `tyreListingCanonicalPath`); this is still the one place that decides where a listing's canonical goes.
 */
const NARROWING_PARAMS = [
	"sort",
	"price",
	"colors",
	"sizes",
	"vehicle",
	"tyres",
	"tyreSize",
	"brand",
	"volume",
	"rating",
] as const;

export type ListingSearchParams = Readonly<Record<string, string | string[] | undefined>>;

/**
 * Is this a page reached by "previous" (`?cursor=…&direction=prev`)?
 *
 * Such a page shows what a "next" page already shows under another address, so it is kept out of the index
 * (`BACKWARD_PAGE_ROBOTS`) and names no canonical: pointing it at the first page was a page claiming to be a
 * copy of one it is not (audit of 2026-12-13, M-08), and `noindex` together with a canonical is two answers
 * to the same question. It stays reachable and its links are followed, so the products on it are still found.
 */
export function isBackwardPage(searchParams: ListingSearchParams): boolean {
	const cursor = searchParams.cursor;
	return typeof cursor === "string" && cursor !== "" && searchParams.direction === "prev";
}

/** `robots` of a page reached by "previous": out of the index, links followed. */
export const BACKWARD_PAGE_ROBOTS = {
	index: false,
	follow: true,
	googleBot: { index: false, follow: true },
} as const;

/** The cursor of a page reached by "next" on an otherwise untouched listing, or `null`. */
export function forwardPageCursor(searchParams: ListingSearchParams): string | null {
	const cursor = searchParams.cursor;
	if (typeof cursor !== "string" || cursor === "") return null;
	if (searchParams.direction === "prev") return null;
	if (NARROWING_PARAMS.some((key) => searchParams[key] !== undefined)) return null;
	return cursor;
}

/**
 * `canonical` for the first page and for every variant of it; the page's own address for a later page;
 * `ownPage`, when the selection the address makes has a page of its own.
 */
export function listingCanonical(
	canonical: string,
	searchParams: ListingSearchParams,
	ownPage?: string | null,
): string {
	if (ownPage) return ownPage;
	const cursor = forwardPageCursor(searchParams);
	if (cursor === null) return canonical;
	// URLSearchParams, as `Pagination` builds its links: the canonical is the address that was followed.
	return `${canonical}?${new URLSearchParams({ cursor, direction: "next" }).toString()}`;
}
