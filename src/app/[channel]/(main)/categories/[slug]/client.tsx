"use client";

import { memo, startTransition, Suspense, use, useCallback, useMemo, useOptimistic } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import mobileCards from "@/ui/components/plp/mobile-cards.module.css";
import { useTranslations } from "next-intl";
import type { BrandFacet, VolumeFacet } from "@/lib/listing/category-facets";
import { parseBrandParam, volumeBand } from "@/lib/listing/facet-params";
import {
	ListingEmptyState,
	ListingFilterPanel,
	ListingToolbar,
	listingResultCount,
	ProductGrid,
	useProductFilters,
	type PriceFilter,
	type ProductCardData,
	type SubcategoryChip,
} from "@/ui/components/plp";
import { applyListingFilters, editListingFilters } from "@/ui/components/plp/listing-filter-params";
import type { SpecFilterGroup } from "@/ui/components/plp/listing-filter-panel";
import type { ListingRatings } from "@/ui/components/plp/listing-toolbar";
import { Pagination } from "@/ui/components/pagination";
import type { ItemList } from "@/ui/components/plp/item-list-measurement";

// An optimistic edit changes controls, never the committed list or its measurement.
const CategoryGrid = memo(ProductGrid);

interface CategoryPageClientProps {
	products: ProductCardData[];
	totalCount: number;
	localeDropped: number;
	pageInfo: {
		hasNextPage: boolean;
		hasPreviousPage: boolean;
		startCursor?: string | null;
		endCursor?: string | null;
	};
	/** The price filter's bands for this category, or none to offer. */
	priceFilter?: PriceFilter | null;
	deferredPrices?: Promise<PriceFilter | null>;
	/**
	 * The accessories and spare parts on this page, when the listing is in its recommended
	 * order and the category also holds main products — the grid heads them.
	 */
	accessoryIds?: readonly string[];
	/**
	 * A fit filter (the car on a roof-rack shelf, the tyre size on the snow-chain shelf) narrowed this listing to
	 * nothing. Its own panel above says so and offers the ways on; a second "no products" line and an idle toolbar
	 * would only contradict it.
	 */
	fitFilterEmpty?: boolean;
	/** The category family for the side panel, "Všetko" first, with each one's count. */
	categoryLinks?: readonly SubcategoryChip[] | null;
	/** The makers on this shelf, with counts (`getCategoryFacets`); empty = no maker filter. */
	brandFacets?: readonly BrandFacet[];
	/** The volume bands on this shelf, with counts; empty = no volume filter. */
	volumeFacets?: readonly VolumeFacet[];
	/** Which list the grid is, for the list events of the measurement (`ItemListMeasurement`). */
	itemList?: ItemList | null;
	/** The parameter filters over the car's sets, worded and counted on the server; empty = none. */
	specFilters?: readonly SpecFilterGroup[];
	/** The order and the filter by the buyers' ratings, worded; absent where the server cannot offer them. */
	ratings?: ListingRatings | null;
	/** Said instead, when the address asks for that order or filter and the server cannot do it now. */
	ratingsNotice?: string;
}

function PaginationSkeleton() {
	return (
		<nav className="flex items-center justify-center gap-x-4 px-4 pt-12">
			<span className="bg-surface-muted h-11 w-28 animate-pulse rounded-xs" />
			<span className="bg-surface-muted h-11 w-28 animate-pulse rounded-xs" />
		</nav>
	);
}

/**
 * The listing below the category banner (premium redesign 2026-09): the filter panel on the
 * left of a wide screen, the count, the order and the grid on the right — four columns from
 * 1440px, three below, two on a tablet, one on a phone, where the filters open in a sheet.
 */
export function CategoryPageClient({
	products,
	totalCount,
	localeDropped,
	pageInfo,
	priceFilter = null,
	deferredPrices,
	accessoryIds = [],
	fitFilterEmpty = false,
	categoryLinks = null,
	brandFacets = [],
	volumeFacets = [],
	itemList = null,
	specFilters = [],
	ratings = null,
	ratingsNotice,
}: CategoryPageClientProps) {
	const t = useTranslations("plp");
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	// Let React discard an uncommitted selection on cancellation or Back. Further
	// edits (including sorting) build on the last click while Saleor is answering.
	const committed = searchParams.toString();
	const [query, select] = useOptimistic(committed);
	const pending = query !== committed;
	const displayed = useMemo(() => new URLSearchParams(query), [query]);
	const selectedBrands = useMemo(() => parseBrandParam(displayed.get("brand")), [displayed]);
	const selectedVolume = volumeBand(displayed.get("volume"))?.value ?? null;
	const applyFilters = useCallback(
		(draft: string) => {
			if (draft === query) return;
			const next = applyListingFilters(draft);
			startTransition(() => {
				select(next);
				router.push(next ? `${pathname}?${next}` : pathname, { scroll: false });
			});
		},
		[router, pathname, query, select],
	);

	const {
		filteredProducts,
		priceRanges,
		selectedColors,
		selectedSizes,
		sortValue,
		activeFilters: baseActiveFilters,
		handleSortChange,
		handleRemoveFilter: removeBaseFilter,
		handleClearFilters,
	} = useProductFilters({
		products,
		// A draft can select a price only once its radio button is visible.
		// Reuse that resolved value for the chip, including its currency.
		priceFilter: deferredPrices && displayed.has("price") ? use(deferredPrices) : priceFilter,
		controls: displayed,
		ratings: ratings !== null,
		onNavigate: applyFilters,
	});

	const volumeLabel = useCallback(
		(value: string) => {
			const band = volumeBand(value);
			if (!band) return value;
			if (!("min" in band)) return t("volumeUpTo", { max: band.max });
			if (!("max" in band)) return t("volumeOver", { min: band.min });
			return t("volumeBetween", { min: band.min, max: band.max });
		},
		[t],
	);

	// The maker and volume chips join the price's, named as the panel names them.
	const activeFilters = useMemo(
		() => [
			...baseActiveFilters,
			...selectedBrands.map((slug) => ({
				key: "brand",
				label: t("brand"),
				value: brandFacets.find((brand) => brand.slug === slug)?.name ?? slug,
			})),
			...(selectedVolume ? [{ key: "volume", label: t("volume"), value: volumeLabel(selectedVolume) }] : []),
			...(ratings && displayed.get("rating") === "4"
				? [{ key: "rating", label: ratings.filter, value: ratings.fourUp }]
				: []),
			...specFilters.flatMap((group) =>
				group.options
					.filter((option) =>
						pending ? displayed.get(group.param)?.trim() === option.value : option.selected,
					)
					.map((option) => ({ key: group.param, label: group.title, value: option.label })),
			),
		],
		[
			pending,
			displayed,
			specFilters,
			baseActiveFilters,
			selectedBrands,
			selectedVolume,
			brandFacets,
			ratings,
			t,
			volumeLabel,
		],
	);

	const handleRemoveFilter = useCallback(
		(key: string, value: string) => {
			if (key === "brand") {
				const slug = brandFacets.find((brand) => brand.name === value)?.slug ?? value;
				applyFilters(editListingFilters(query, { type: "brand", slug }));
			} else if (key === "volume" || key === "rating" || specFilters.some((group) => group.param === key)) {
				applyFilters(editListingFilters(query, { type: "set", key, value: null }));
			} else {
				removeBaseFilter(key, value);
			}
		},
		[brandFacets, applyFilters, query, removeBaseFilter, specFilters],
	);

	const resultCount = listingResultCount({
		totalCount,
		renderedCount: filteredProducts.length,
		localeDropped,
		hasClientSideFilters: selectedColors.length > 0 || selectedSizes.length > 0,
	});

	const groupHeading = useMemo(() => {
		const accessories = new Set(accessoryIds);
		const first = filteredProducts.find((product) => accessories.has(product.id));
		return first ? { beforeProductId: first.id, label: t("accessoriesHeading") } : null;
	}, [accessoryIds, filteredProducts, t]);

	if (fitFilterEmpty && filteredProducts.length === 0) return null;

	const hasPanel =
		Boolean(categoryLinks?.length) ||
		priceRanges.length > 0 ||
		brandFacets.length > 0 ||
		volumeFacets.length > 0 ||
		ratings !== null ||
		specFilters.length > 0;
	const panel = hasPanel
		? {
				categoryLinks,
				allLabel: t("allInCategory"),
				priceRanges,
				deferredPrices,
				query,
				onChange: applyFilters,
				brands: brandFacets,
				volumes: volumeFacets.map((facet) => ({ ...facet, label: volumeLabel(facet.value) })),
				specFilters,
				rating: ratings && { title: ratings.filter, label: ratings.fourUp },
				activeCount: activeFilters.length,
				hideSpecCounts: pending,
			}
		: null;

	return (
		<div className="max-w-page mx-auto w-full px-4 pt-4 pb-16 sm:px-6 lg:px-8 lg:pt-6">
			<div
				className={
					hasPanel
						? "lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-6 xl:grid-cols-[17rem_minmax(0,1fr)]"
						: ""
				}
			>
				{panel && (
					<aside className="hidden lg:block">
						{/* Below the sticky header, never under it. */}
						<div className="border-border-default bg-surface-card sticky top-[calc(var(--header-offset)+1.25rem)] max-h-[calc(100dvh-var(--header-offset)-2.5rem)] scroll-pt-20 overflow-y-auto rounded-md border px-4 pb-1 shadow-xs [scrollbar-width:thin]">
							<ListingFilterPanel {...panel} />
						</div>
					</aside>
				)}
				<div className={`min-w-0 ${mobileCards.switchable}`}>
					<ListingToolbar
						resultCount={resultCount}
						pending={pending}
						sortValue={sortValue}
						onSortChange={handleSortChange}
						activeFilters={activeFilters}
						onRemoveFilter={handleRemoveFilter}
						panel={panel}
						ratings={ratings}
						ratingsNotice={ratingsNotice}
					/>
					<div aria-busy={pending} className={pending ? "opacity-60" : undefined}>
						{filteredProducts.length > 0 ? (
							<CategoryGrid
								products={filteredProducts}
								groupHeading={groupHeading}
								columns={hasPanel ? "listing" : "full"}
								list={itemList}
							/>
						) : (
							<ListingEmptyState
								totalCount={totalCount}
								localeDropped={localeDropped}
								hasActiveFilters={activeFilters.length > 0}
								onClearFilters={handleClearFilters}
							/>
						)}
						<Suspense fallback={<PaginationSkeleton />}>
							<Pagination pageInfo={pageInfo} />
						</Suspense>
					</div>
				</div>
			</div>
		</div>
	);
}
