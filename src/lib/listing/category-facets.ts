import { cacheLife, cacheTag } from "next/cache";
import { CategoryFacetsDocument, type CategoryFacetsQuery } from "@/gql/graphql";
import { getLocaleFromChannel } from "@/config/locale";
import { createKeptRead } from "@/lib/cache/kept-read";
import { answered, settle, valueOrThrow, type CachedRead } from "@/lib/cache-fault";
import { CACHE_PROFILES, CATEGORY_PAGE_LIFE, buildTag } from "@/lib/cache-manifest";
import { executePublicGraphQL } from "@/lib/graphql";
import { VOLUME_BANDS, bandOfVolume } from "./facet-params";
import { partitionShelf, type ProductIdGroups } from "./product-roles";
import { READ_ALL_LIMIT } from "./category-prices";

/**
 * The makers and the volume bands a category holds in a channel, with how many products each —
 * the "Značka" and "Objem" sections of the listing's filter panel (second pass, 2026-09-24).
 *
 * Data-backed only: a maker is offered because products of it are on this shelf, a band because
 * products of that volume are. Read whole up to `READ_ALL_LIMIT` products (every main category
 * but the roof-rack sets, which are one make's thousands of vehicle-specific sets and have the
 * vehicle filter instead); above it there are no facets and the sections are not shown. The
 * counts describe the category, not the page or the other filters in force — like the price
 * bands, one cached answer serves every visit.
 */

export interface BrandFacet {
	readonly slug: string;
	readonly name: string;
	readonly count: number;
}

export interface VolumeFacet {
	readonly value: string;
	readonly count: number;
}

export interface CategoryFacets {
	/** At least two makers, most products first; otherwise empty. */
	readonly brands: readonly BrandFacet[];
	/** The bands that hold something, in order; empty when volume is not this shelf's fact. */
	readonly volumes: readonly VolumeFacet[];
	/** Server only. Present if a complete shelf needs a finer split than product types. */
	readonly productGroups?: ProductIdGroups;
	/** Server-only window hints, never used to determine which cards match. */
	readonly brandGroups?: readonly { slug: string; main: number; accessories: number }[];
}

const PAGE = 100;
/** A visitor waits this long at most, and only when the process holds no answer yet (`@/lib/cache/kept-read`). */
const WAIT_MS = 2_000;
const LOAD_DEADLINE_MS = 8_000;
/** The counts per maker and volume band: five minutes old is as good as new. */
const FRESH_MS = 5 * 60_000;
const PAUSE_MS = 10_000;
/** The volume filter is offered when most of the shelf states a volume. */
const VOLUME_SHARE = 0.4;

type Node = NonNullable<NonNullable<CategoryFacetsQuery["category"]>["products"]>["edges"][number]["node"];

/** Pure half of `getCategoryFacets`, exported for its test. */
export function facetsFromNodes(nodes: readonly Node[], expected?: number | null): CategoryFacets {
	const split = partitionShelf(nodes, expected);
	const main = new Set(split?.main);
	const byBrand = new Map<string, { main: number; accessories: number }>();
	const brands = new Map<string, { name: string; count: number }>();
	const volumes = new Map<string, number>();
	let withVolume = 0;

	for (const node of nodes) {
		if (split) {
			for (const slug of new Set(node.brand?.values.map((value) => value.slug))) {
				if (!slug) continue;
				const counts = byBrand.get(slug) ?? { main: 0, accessories: 0 };
				counts[main.has(node.id) ? "main" : "accessories"]++;
				byBrand.set(slug, counts);
			}
		}
		const brand = node.brand?.values?.[0];
		if (brand?.slug && brand.name) {
			const entry = brands.get(brand.slug) ?? { name: brand.name, count: 0 };
			entry.count += 1;
			brands.set(brand.slug, entry);
		}
		const litres = Number.parseFloat(node.volume?.values?.[0]?.name ?? "");
		const band = bandOfVolume(litres);
		if (band) {
			withVolume += 1;
			volumes.set(band.value, (volumes.get(band.value) ?? 0) + 1);
		}
	}

	const brandList = [...brands.entries()]
		.map(([slug, { name, count }]) => ({ slug, name, count }))
		.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
	const volumeList = VOLUME_BANDS.flatMap((band) => {
		const count = volumes.get(band.value) ?? 0;
		return count > 0 ? [{ value: band.value, count }] : [];
	});

	return {
		...(split?.corrected && { productGroups: { main: split.main, accessories: split.accessories } }),
		...(byBrand.size && { brandGroups: Array.from(byBrand, ([slug, counts]) => ({ slug, ...counts })) }),
		brands: brandList.length >= 2 ? brandList : [],
		volumes:
			nodes.length > 0 && withVolume / nodes.length >= VOLUME_SHARE && volumeList.length >= 2
				? volumeList
				: [],
	};
}

/**
 * Throws on a fault to the caller: an outage must not become "no filters" for minutes. Inside the cache it
 * is a value that is remembered for seconds only (`@/lib/cache-fault`).
 *
 * The category count is a planning hint. Skip large shelves and read the two
 * ends of a two-page shelf concurrently within the existing wait budget.
 */
export async function getCategoryFacets(
	baseSlug: string,
	channel: string,
	categorySize = 0,
): Promise<CategoryFacets | null> {
	return valueOrThrow(await readCategoryFacets(baseSlug, channel, categorySize));
}

interface FacetsRequest {
	readonly baseSlug: string;
	readonly channel: string;
	/** Optional for a cold read before the category total is known. */
	readonly categorySize?: number;
}

const keptFacets = createKeptRead<FacetsRequest, CategoryFacets | null>({
	name: "category-facets",
	freshMs: FRESH_MS,
	pauseMs: PAUSE_MS,
	loadDeadlineMs: LOAD_DEADLINE_MS,
	load: computeCategoryFacets,
});

/** Shares the existing kept answer and in-flight read with the first listing request. */
export function prewarmCategoryFacets(baseSlug: string, channel: string): Promise<boolean> {
	return keptFacets.prewarm(`${channel}\u0000${baseSlug}`, { baseSlug, channel });
}

/** For tests. */
export function __forgetCategoryFacets(): void {
	keptFacets.forget();
}

async function readCategoryFacets(
	baseSlug: string,
	channel: string,
	categorySize: number,
): Promise<CachedRead<CategoryFacets | null>> {
	"use cache";
	const locale = getLocaleFromChannel(channel);
	cacheLife(CATEGORY_PAGE_LIFE);
	cacheTag(buildTag(CACHE_PROFILES.categories, { channel, locale, slug: baseSlug }));

	if (categorySize > READ_ALL_LIMIT) return answered(null);
	return settle(() =>
		keptFacets.read(`${channel}\u0000${baseSlug}`, { baseSlug, channel, categorySize }, WAIT_MS),
	);
}

async function computeCategoryFacets(
	{ baseSlug, channel, categorySize = 0 }: FacetsRequest,
	signal: AbortSignal,
): Promise<CategoryFacets | null> {
	// Only the first page selects the count: Saleor counts the whole category for each page that does.
	const read = async (after: string | null, withTotal: boolean, last?: number) => {
		const result = await executePublicGraphQL(CategoryFacetsDocument, {
			variables: { slug: baseSlug, channel, first: last ? undefined : PAGE, last, after, withTotal },
			revalidate: 0,
			retry: false,
			signal,
		});
		if (!result.ok) throw new Error(`[Listing] facets unavailable for ${baseSlug}: ${result.error.message}`);
		return result.data.category?.products ?? null;
	};

	// These are the same two requests as with forward paging. Starting from the
	// end saves a round trip on the critical path. A stale size must never make
	// a gap or duplicate look like a complete shelf.
	const tailSize = categorySize > PAGE && categorySize <= 2 * PAGE ? categorySize - PAGE : 0;
	const [first, tail] = await Promise.all([read(null, true), tailSize ? read(null, false, tailSize) : null]);
	let page = first;
	if (!page || (page.totalCount ?? 0) > READ_ALL_LIMIT) return null;
	const expected = page.totalCount;
	const nodes: Node[] = page.edges.map(({ node }) => node);
	// The size is a hint from a page that can be minutes older than the shelf. The two ends are used
	// only when they are exactly the shelf Saleor counts now. When a product has come or gone since
	// (the count differs, or the ends overlap or leave a gap), the shelf is read forward from the first
	// page below, as it is without a hint: one more request. Answering "no filters" there took the maker
	// and volume filters off the shelf until the page with the old count was itself replaced.
	let whole = false;
	if (
		tailSize &&
		tail &&
		expected === categorySize &&
		nodes.length === PAGE &&
		tail.edges.length === tailSize
	) {
		const end = tail.edges.map(({ node }) => node);
		if (new Set([...nodes, ...end].map(({ id }) => id)).size === expected) {
			nodes.push(...end);
			whole = true;
		}
	}
	const cursors = new Set<string>();
	while (!whole && page.pageInfo.hasNextPage) {
		const cursor = page.pageInfo.endCursor;
		if (!cursor || cursors.has(cursor) || nodes.length >= READ_ALL_LIMIT) return null;
		cursors.add(cursor);
		const next = await read(cursor, false);
		if (!next || !next.edges.length) return null;
		nodes.push(...next.edges.map(({ node }) => node));
		page = next;
	}
	return facetsFromNodes(nodes, expected);
}
