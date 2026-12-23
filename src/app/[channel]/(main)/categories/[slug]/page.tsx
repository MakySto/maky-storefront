import { CatalogueFallback } from "@/ui/components/shared/catalogue-fallback";
import { Suspense } from "react";
import {
	baseSlugForCategoryId,
	categoryBaseSlug,
	categorySegment,
	categoryUrlFor,
	saleorSlugFor,
} from "@/config/category-routes";
import { notFound } from "next/navigation";
import { type Metadata } from "next";
import { getTranslations } from "next-intl/server";
import {
	ProductListByCategoryDocument,
	ProductListByCategoryGroupedDocument,
	type ProductListByCategoryQuery,
	type ProductListByCategoryGroupedQuery,
} from "@/gql/graphql";
import { executePublicGraphQL } from "@/lib/graphql";
import {
	cachedOutcome,
	catchUpstreamError,
	logUpstreamError,
	upstreamError,
	type ResourceOutcome,
} from "@/lib/saleor/resource-outcome";
import { applyCategoryPageCache } from "@/lib/cache-manifest";
import { rememberBriefly } from "@/lib/cache-fault";
import { getPaginatedListVariables } from "@/lib/utils";
import { ProductsPerPage } from "@/app/config";
import { parseEditorJSToText } from "@/lib/editorjs";
import { readCategoryArticle } from "@/lib/category-description";
import { ContentBlocks } from "@/ui/components/catalog/content-blocks";
import {
	CategoryHero,
	SubcategoryNav,
	priceBandFormatter,
	priceRangeOptions,
	transformToProductCard,
	type PriceFilter,
	type ProductCardData,
} from "@/ui/components/plp";
import type { SpecFilterGroup } from "@/ui/components/plp/listing-filter-panel";
import { getSceneryOrNone } from "@/lib/homepage/scenery";
import { marketHref, REVERSE_MAP } from "@/lib/channel-map";
import { buildCanonicalUrl, counterpartAlternates } from "@/lib/seo/hreflang";
import {
	BACKWARD_PAGE_ROBOTS,
	forwardPageCursor,
	isBackwardPage,
	listingCanonical,
} from "@/lib/seo/listing-canonical";
import { marketOpenGraph, truncateText } from "@/lib/seo/metadata";
import { buildSortVariables, buildFilterVariables } from "@/ui/components/plp/filter-utils";
import {
	NO_PRODUCTS_SENTINEL_ID,
	resolveVehicleListingFilter,
	settleVehicleFilter,
	vehicleFilterIds,
	vehicleFilterRequestOf,
	type VehicleListingFilter as VehicleFilterState,
} from "@/lib/fitment/plp-vehicle-filter";
import {
	getVehicleSetShelves,
	setsPerShelf,
	type VehicleSetShelves,
} from "@/lib/fitment/vehicle-set-shelves";
import { vehicleSpecFilters } from "@/lib/fitment/vehicle-spec-filters";
import { specTitle, specValueLabel } from "@/lib/fitment/offer-specs";
import { productSetFacts } from "@/lib/fitment/set-facts";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { isDatasetStale } from "@/lib/fitment/resolve";
import { KARGO_CATEGORY_ID } from "@/config/kargo-slugs";
import type { CategoryChip } from "@/lib/listing/category-navigation";
import { VanShelfHint, VehicleShelfElsewhere } from "@/ui/components/fitment/vehicle-shelf-elsewhere";
import { catalogLanguageForChannel } from "@/lib/catalog-content/language";
import { VehicleListingFilter } from "@/ui/components/fitment/vehicle-listing-filter";
import { TyreListingFilter } from "@/ui/components/fitment/tyre-listing-filter";
import { attachSetFacts } from "@/lib/fitment/card-facts";
import { isRatedCursor, loadRatedPage } from "@/lib/listing/rated-listing";
import { attachTyreFit } from "@/lib/tyre-size/card-fit";
import { tyreFilterRequestOf, tyreSizeParamOf } from "@/lib/tyre-size/listing-param";
import { tyreListingCanonicalPath } from "@/lib/tyre-size/size-page-route";
import {
	resolveTyreListingFilter,
	tyreFilterAnswers,
	tyreFilterIds,
	tyreFilterSize,
} from "@/lib/tyre-size/plp-tyre-filter";
import { CatalogMakeIndex } from "@/ui/components/catalog/make-index";
import { TyreFamilyDirectory } from "@/ui/components/fitment/tyre-family-directory";
import { TyreSizeDirectory } from "@/ui/components/fitment/tyre-size-directory";
import { isTyreShelf } from "@/config/tyre-shelves";
import { HeroBenefits } from "@/ui/components/homepage/hero-benefits";
import { STOREFRONT_CATEGORIES, categoryFitmentKind } from "@/config/categories";
import { CategoryPageClient } from "./client";
import { formatPageTitleOnce, meaningfulTitle } from "@/config/brand";
import { getLocaleConfigByLocale, getLocaleFromChannel } from "@/config/locale";
import {
	isSourceLocale,
	resolveExactLocaleCategory,
	resolveExactLocaleProducts,
} from "@/lib/saleor/exact-locale";
import { MarketSwitchTargets } from "@/ui/components/header/market-switch-targets";
import { lookupBySlug } from "@/lib/saleor/slug-lookup";
import { getCategoryMarketPresence } from "@/lib/saleor/category-presence";
import { categoryCounterparts } from "@/lib/seo/category-counterparts";
import { CategoryParent } from "@/ui/components/header/current-navigation";
import { getCategoryNavigation } from "@/lib/listing/category-navigation";
import { readCategoryOutcome, type CategoryRead as Category } from "@/lib/listing/category-outcome";
import { READ_ALL_LIMIT, getCategoryPriceBands } from "@/lib/listing/category-prices";
import { getCategoryFacets } from "@/lib/listing/category-facets";
import { parseBrandParam, volumeBand, volumeRange } from "@/lib/listing/facet-params";
import { carrierWindow, hasCarrierPriority, type CarrierOrder } from "@/lib/listing/carrier-order";
import { listingGroupFilter, firstBrandChoices } from "@/lib/listing/product-roles";
import { getProductTypeGroups } from "@/lib/listing/product-groups";
import { isGroupCursor, loadGroupedPage, parseGroupPosition } from "@/lib/listing/grouped-listing";
import { baseNamesById } from "@/lib/analytics/base-names";
import { withRatings } from "@/lib/reviews/cards";
import { atLeast, matchRated, ratedOrder, type RatedMatches } from "@/lib/reviews/rated";

/** A main category's line over its banner title — the homepage tile's, from the `home` messages. */
const CATEGORY_TAGLINES: Readonly<Record<string, string>> = {
	roofRacks: "tileRoofRacks",
	roofBoxes: "tileRoofBoxes",
	bikeCarriers: "tileBikeCarriers",
	skiCarriers: "tileSkiCarriers",
	roofTents: "tileRoofTents",
	carFridges: "tileCarFridges",
};

/**
 * The meta description a category without an SEO description of its own gets: the start of its page text, cut at a
 * word to the length a search result shows. The whole text used to go in, and a long category text (bike carriers,
 * the Kargo page) would have made a paragraph of it.
 */
const fallbackDescription = (text: string | null | undefined): string =>
	text ? truncateText(text, 155) : "";

/**
 * The description of a category for a search result: its own SEO description, else the start of its page
 * text, else one sentence built from what is known of it, its name and how much it holds in this market.
 *
 * The last step used to be the bare name: 19 of the 28 Slovak categories had a meta description that was
 * the category's name and nothing else (measured 2026-11-15; Bing reported the same pages as "meta
 * description too short"). The sentence is a floor, not the text: whatever CFM writes into Saleor wins.
 */
function categoryMetaDescription(
	category: Category,
	plainDescription: string | null,
	sentence: (values: { category: string; count: number }) => string,
): string {
	const own = category.seoDescription || fallbackDescription(plainDescription);
	if (own) return own;
	const count = category.products?.totalCount ?? 0;
	// An empty category has nothing to count; it is `noindex` and keeps the name.
	return count > 0
		? sentence({ category: category.name, count })
		: meaningfulTitle(category.seoTitle) || category.name;
}

/** A category that exists but holds nothing in the channel it was read for. */
const categoryIsEmpty = (category: Category): boolean => (category.products?.totalCount ?? 0) === 0;

async function getCategoryOutcomeCached(
	slug: string,
	channel: string,
	locale: string,
): Promise<ResourceOutcome<Category>> {
	"use cache";
	applyCategoryPageCache({ channel, locale, slug });

	// A fault is remembered for seconds only (`cachedOutcome`): an outage must not be remembered as
	// "this category does not exist" for up to an hour, nor thrown out of the cache, where it
	// would fail the prerender that is waiting for it. The read itself keeps its last answer and
	// refreshes it behind the visitor (`@/lib/listing/category-outcome`).
	const outcome = await cachedOutcome(() => readCategoryOutcome(slug, channel, locale));

	// An empty category and a category without its translation are states that end on their own,
	// when the products or the texts arrive, and `noindex` is the one answer a crawler does not
	// come back to soon. So they are not kept for the entry's life: stale after 5 s, gone after 300 s,
	// the same short life a fault gets (`@/lib/cache-fault`). A temporarily incomplete
	// carrier index is retried on the same short schedule without losing the category.
	if (
		outcome.status === "not-found" ||
		(outcome.status === "found" &&
			(categoryIsEmpty(outcome.resource) || outcome.resource.carrierOrder === null))
	) {
		rememberBriefly();
	}
	return outcome;
}

/** `found` | `not-found` | `upstream-error`, shared by the page and its metadata. */
async function getCategoryOutcome(slug: string, channel: string): Promise<ResourceOutcome<Category>> {
	const locale = getLocaleFromChannel(channel);
	return catchUpstreamError(() => getCategoryOutcomeCached(slug, channel, locale));
}

type PageProps = {
	params: Promise<{ slug: string; channel: string }>;
	searchParams: Promise<{
		cursor?: string;
		direction?: string;
		sort?: string;
		price?: string;
		colors?: string;
		sizes?: string;
		vehicle?: string;
		tyres?: string;
		tyreSize?: string;
		brand?: string;
		volume?: string;
		rating?: string;
	}>;
};

/**
 * `params.slug` is the URL segment, which abroad is the localized one (`stresni-nosice`).
 * Saleor, the cache tag and the fitment shelf all know the category by its base slug — see
 * `config/category-routes.ts`. Every lookup goes through this, every link and canonical
 * through `categoryUrlFor`.
 */
const baseSlugOf = (params: { slug: string; channel: string }) =>
	categoryBaseSlug(params.channel, params.slug);

/**
 * The slug Saleor is asked for: the base slug, except for a category that is being renamed there (Kargo),
 * where it is whichever of its two slugs Saleor holds right now (`saleorSlugFor`). Addresses, the fitment
 * shelf and the banner go by `baseSlugOf`.
 */
const saleorSlugOf = (params: { slug: string; channel: string }) => saleorSlugFor(baseSlugOf(params));

export const generateMetadata = async (props: PageProps): Promise<Metadata> => {
	const params = await props.params;
	const outcome = await getCategoryOutcome(saleorSlugOf(params), params.channel);

	if (outcome.status === "upstream-error") {
		// Could not verify. `noindex`, no canonical, and no "not found" title —
		// that would be a claim we cannot support.
		return { robots: { index: false, follow: false, googleBot: { index: false, follow: false } } };
	}

	if (outcome.status === "not-found") {
		// Streaming/PPR can't set a 404 status after the shell is flushed, so the
		// noindex robots meta is the only crawler-visible not-found signal here
		// until the proxy gate lands.
		const t = await getTranslations({
			locale: getLocaleFromChannel(params.channel),
			namespace: "pages",
		});
		return {
			title: t("notFound"),
			robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
		};
	}

	const category = outcome.resource;

	// A description that is an article (lead, then sections) speaks with its lead only.
	const plainDescription =
		readCategoryArticle(category.description)?.heroText ?? parseEditorJSToText(category.description);
	const tPlp = await getTranslations({ locale: getLocaleFromChannel(params.channel), namespace: "plp" });
	const description = categoryMetaDescription(category, plainDescription, (values) =>
		tPlp("categoryMetaDescription", values),
	);

	// The SEO title when Saleor has one, the name when it does not — and the brand once.
	// This used to be `${name} | ${seoTitle || parent title}`, which printed the category
	// twice wherever the SEO title was the name itself: "Autochladničky | Autochladničky",
	// with no brand at all. Built the way the other pages build theirs.
	// A seoTitle that is only the shop's name (CFM's translations, 2026-09-26) is no title at all.
	const title = formatPageTitleOnce(meaningfulTitle(category.seoTitle) ?? category.name);

	// A category that exists but holds nothing in THIS channel.
	//
	// `category(slug:)` takes no channel argument — categories are global in
	// Saleor, only their products are per channel — so every category resolves in
	// every market and renders an empty listing at HTTP 200 with a self-canonical.
	// Twelve of the thirty are currently in that state and four of them sit in the
	// main navigation, so 404 is the wrong answer: it would 404 a URL the site
	// links to from every page. `noindex` with no canonical is the right one, and
	// it reverts on its own the moment the channel gets stock — no deploy.
	if (categoryIsEmpty(category)) {
		return {
			title,
			description,
			robots: { index: false, follow: true, googleBot: { index: false, follow: true } },
			// No canonical, deliberately: a self-canonical nominates the URL, which
			// is the opposite of what noindex is here to say.
		};
	}

	const firstPage = buildCanonicalUrl(
		REVERSE_MAP[params.channel] || params.channel,
		categoryUrlFor(params.channel, baseSlugOf(params)),
	);
	// A later page of the listing is its own canonical; a narrowed or re-ordered list still points at
	// the category (`listingCanonical`, the one place that decides it).
	const searchParams = await props.searchParams;
	// A page reached by "previous" shows what a "next" page already shows: out of the index, links followed,
	// no canonical (it is not a copy of the first page) and no counterparts.
	if (isBackwardPage(searchParams)) return { title, description, robots: BACKWARD_PAGE_ROBOTS };
	// The chain shelf narrowed by a tyre size is a copy of that size's page, not of the shelf.
	const sizePagePath = await tyreListingCanonicalPath(params.channel, baseSlugOf(params), searchParams);
	const sizePage = sizePagePath
		? buildCanonicalUrl(REVERSE_MAP[params.channel] || params.channel, sizePagePath)
		: null;
	const canonical = listingCanonical(firstPage, searchParams, sizePage);
	// Neither is this category in another market: another market's page two holds other products, and the
	// size page names its own counterparts.
	const laterPage = forwardPageCursor(searchParams) !== null || sizePage !== null;

	return {
		title,
		description,
		// Category listings had no canonical at all, while product pages have always
		// had one. The toolbar appends ?sort= and filter params, so without this every
		// sort order is a separate indexable URL competing with the clean one. Points
		// at the bare path, deliberately dropping the query (a later page of the listing
		// excepted, see `listingCanonical` above). No hreflang: the slugs are
		// Slovak and the other markets' category pages are unverified — matching what
		// the PDP does rather than asserting pages that may not resolve.
		alternates: {
			// `categoryUrlFor`, not `/${category.slug}`. That form pointed all 22 categories outside
			// the catalogue — `nordrive-stresne-nosice` among them — at a root URL the proxy does not
			// route: on maky.store 2026-09-16 the canonical of `/sk/categories/nordrive-stresne-nosice`
			// was `/sk/nordrive-stresne-nosice`, which answers "Produkt nenájdený" with `noindex`. And
			// abroad `category.slug` is whatever Saleor's translation says, not the URL routed here.
			canonical,
			// The same category, in each live market where it resolves in that market's language
			// and holds products — the two conditions under which that page is indexable too. The
			// other markets are one cached read (`getCategoryMarketPresence`); this page is listed, or
			// the empty-in-this-channel branch above would have returned.
			// A later page has no counterpart: another market's page two holds other products, and its
			// first page is not this page in another language.
			...(laterPage
				? {}
				: {
						languages: counterpartAlternates(
							REVERSE_MAP[params.channel] || params.channel,
							await categoryCounterparts(
								saleorSlugOf(params),
								params.channel,
								true,
								getCategoryMarketPresence,
							),
						),
					}),
		},
		openGraph: marketOpenGraph(params.channel, canonical),
	};
};

export default function Page(props: PageProps) {
	return (
		<Suspense
			fallback={
				<CatalogueFallback destination="category">
					<PageSkeleton />
				</CatalogueFallback>
			}
		>
			<CategoryContent params={props.params} searchParams={props.searchParams} />
		</Suspense>
	);
}

async function CategoryContent({
	params: paramsPromise,
	searchParams,
}: {
	params: PageProps["params"];
	searchParams: PageProps["searchParams"];
}) {
	const params = await paramsPromise;
	const baseSlug = baseSlugOf(params);
	const saleorSlug = saleorSlugOf(params);
	const [outcome, t, navigation, scenery] = await Promise.all([
		getCategoryOutcome(saleorSlug, params.channel),
		getTranslations({ locale: getLocaleFromChannel(params.channel), namespace: "plp" }),
		// The parent and the row of sub-categories are a way around the listing, not the listing:
		// a fault leaves them out and the page renders as before.
		getCategoryNavigation(saleorSlug, params.channel).catch((error: unknown) => {
			console.warn(
				`[Listing] category navigation left out for ${saleorSlug}:`,
				error instanceof Error ? error.message : error,
			);
			return null;
		}),
		// The banner photo decorates; without it the banner is the dark one with the mountains.
		getSceneryOrNone(params.channel),
	]);

	// A fault is not an absence. notFound() here would claim a live category is
	// gone every time Saleor hiccups.
	if (outcome.status === "upstream-error") {
		logUpstreamError("category", outcome, { slug: params.slug, channel: params.channel });
		throw new Error(`category lookup failed for ${params.slug}: ${outcome.message}`);
	}

	if (outcome.status === "not-found") {
		notFound();
	}

	const category = outcome.resource;
	const article = readCategoryArticle(category.description);
	const plainDescription = article ? article.heroText : parseEditorJSToText(category.description);
	const locale = getLocaleFromChannel(params.channel);
	const [tHome, tCommon] = await Promise.all([
		getTranslations({ locale, namespace: "home" }),
		getTranslations({ locale, namespace: "common" }),
	]);
	const getVehicle = categoryVehicleReader(params.channel, baseSlug, searchParams);
	const tagline = CATEGORY_TAGLINES[STOREFRONT_CATEGORIES.find((c) => c.slug === baseSlug)?.key ?? ""];

	// From the shelf down, as a product's trail goes (`lib/product-trail.server.ts`), and without "Domov": the
	// logo leads home. A top-level shelf has nothing above it to go back to, so it draws no trail at all.
	const breadcrumbs = navigation?.parent
		? [
				{ label: navigation.parent.name, href: navigation.parent.href },
				{ label: category.name, href: marketHref(params.channel, categoryUrlFor(params.channel, baseSlug)) },
			]
		: [];

	return (
		<>
			{/* Own boundary: it asks the other live channels, and the listing must never wait. */}
			<Suspense fallback={null}>
				<CategorySwitchTargets
					baseSlug={saleorSlug}
					channel={params.channel}
					listedHere={!categoryIsEmpty(category)}
				/>
			</Suspense>
			{navigation?.parent && (
				<CategoryParent
					page={marketHref(params.channel, categoryUrlFor(params.channel, baseSlug))}
					parent={navigation.parent.href}
				/>
			)}
			<CategoryHero
				title={category.name}
				description={plainDescription}
				// A subcategory already names the parent in its breadcrumb.
				eyebrow={!navigation?.parent && tagline ? tHome(tagline) : null}
				disclosure={{ more: tCommon("showMore"), less: tCommon("showLess") }}
				compact
				photo={
					scenery?.banners[baseSlug] ??
					(navigation?.parent ? scenery?.banners[navigation.parent.baseSlug] : undefined) ??
					null
				}
				breadcrumbs={breadcrumbs}
			/>
			{navigation?.chips && (
				<div className="max-w-page mx-auto w-full px-4 pt-3 sm:px-6 sm:pt-4 lg:px-8">
					{/* The row first as it always was; the car's counts arrive in it when the car is known. Its own
					    boundary, so the row never waits for the car's sets to be counted. */}
					<Suspense
						fallback={
							<SubcategoryNav
								label={t("subcategories")}
								allLabel={t("allInCategory")}
								chips={navigation.chips}
							/>
						}
					>
						<VehicleSubcategoryNav
							chips={navigation.chips}
							label={t("subcategories")}
							allLabel={t("allInCategory")}
							channel={params.channel}
							getVehicle={getVehicle}
						/>
					</Suspense>
				</div>
			)}
			<Suspense
				fallback={
					<CatalogueFallback destination="category">
						<ProductsGridSkeleton />
					</CatalogueFallback>
				}
			>
				<CategoryProducts
					getVehicle={getVehicle}
					params={paramsPromise}
					searchParams={searchParams}
					// What the category lookup above already counted: the side reads of a shelf this big skip the
					// hundred-product page they would otherwise read only to find that out.
					categorySize={category.products?.totalCount ?? 0}
					order={category.carrierOrder ?? undefined}
					categoryId={category.id}
					// The family's own listing holds every sub-shelf's sets; a sub-shelf only its own.
					familyRoot={Boolean(navigation?.chips?.some((chip) => chip.current && chip.label === null))}
					// A sub-shelf (Nordrive, Kargo, Thule …) that holds none of the car's sets points to its family's
					// page, which is where the sets are, instead of saying they are not on sale.
					familyShelf={
						navigation?.parent && categoryFitmentKind(navigation.parent.baseSlug) !== null
							? {
									name: navigation.parent.name,
									path: categoryUrlFor(
										params.channel,
										baseSlugForCategoryId(navigation.parent.id) ?? navigation.parent.baseSlug,
									),
									saleorSlug: saleorSlugFor(
										baseSlugForCategoryId(navigation.parent.id) ?? navigation.parent.baseSlug,
									),
									baseSlug: baseSlugForCategoryId(navigation.parent.id) ?? navigation.parent.baseSlug,
								}
							: null
					}
					// The van shelf's chip, for the line that points a van there; not on the van shelf itself.
					vanShelf={navigation?.chips?.find((chip) => chip.id === KARGO_CATEGORY_ID && !chip.current) ?? null}
				/>
			</Suspense>
			{/* The snow-chain shelf's way to its pages by tyre size and by rim. Its own boundary: it asks what the
			    channel sells, and the listing must never wait for it. Nothing on any other shelf. */}
			{isTyreShelf(baseSlug) ? (
				<Suspense fallback={null}>
					<TyreSizeDirectory channel={params.channel} />
				</Suspense>
			) : null}
			{/* The article's sections: below the listing, server-rendered in full, no interaction needed. */}
			{article && article.body.length > 0 ? (
				<section
					aria-label={category.name}
					className="border-border-default max-w-page mx-auto mt-10 w-full border-t px-4 pt-8 pb-4 sm:px-6 lg:px-8"
				>
					<div className="max-w-3xl">
						<ContentBlocks
							blocks={article.body}
							market={REVERSE_MAP[params.channel] ?? params.channel}
							id="category-article"
						/>
					</div>
				</section>
			) : null}
			{/* Below the listing, and in its own Suspense: reading the 9.7 MB catalogue
			    snapshot must never hold up the products this page exists to show. It
			    renders nothing at all for a category that has no vehicle pages, so the
			    boundary has no fallback — there is nothing to reserve space for. */}
			<Suspense fallback={null}>
				<CatalogMakeIndex channel={params.channel} slug={categorySegment(params.channel, baseSlug)} />
			</Suspense>
			{/* The approved listing closes on the shop's four promises, in a warm band. */}
			<HeroBenefits channel={params.channel} variant="band" />
		</>
	);
}

/**
 * The same category at each live market's own localized root, for the header's market
 * switcher — which used to keep this market's segment (`/cz/stresni-nosice` →
 * `/de/stresni-nosice`, a path the German proxy does not route).
 */
async function CategorySwitchTargets({
	baseSlug,
	channel,
	listedHere,
}: {
	baseSlug: string;
	channel: string;
	/** Whether this page's own market is a listed one — what the page itself has just read. */
	listedHere: boolean;
}) {
	const counterparts = await categoryCounterparts(baseSlug, channel, listedHere, getCategoryMarketPresence);
	return (
		<MarketSwitchTargets paths={Object.fromEntries(counterparts.map(({ market, path }) => [market, path]))} />
	);
}

/**
 * Chips and products share a single garage lookup and set resolution for this render only.
 * Read search params inside their Suspense boundaries, never while rendering the hero.
 */
function categoryVehicleReader(channel: string, baseSlug: string, searchParams: PageProps["searchParams"]) {
	async function read() {
		const filter: VehicleFilterState =
			categoryFitmentKind(baseSlug) === null
				? { state: "out-of-scope" }
				: await resolveVehicleListingFilter(vehicleFilterRequestOf((await searchParams).vehicle), {
						categorySlug: baseSlug,
						language: catalogLanguageForChannel(channel),
					});
		const shelves = filter.state === "active" ? await getVehicleSetShelves(channel, filter.productIds) : null;
		return { filter, shelves };
	}
	let pending: ReturnType<typeof read> | undefined;
	return () => (pending ??= read());
}

/**
 * The row of sub-categories, with how many of the shopper's car's sets each shelf holds while the listing is narrowed
 * to the car: "Všetko 16 · Nordrive 12 · Menabo 4 · Thule 0". A shelf the programme does not cover (accessories,
 * spare parts) gets no number, and without a car, or when the sets cannot be counted, the row is the plain one.
 */
async function VehicleSubcategoryNav({
	chips,
	label,
	allLabel,
	channel,
	getVehicle,
}: {
	chips: readonly CategoryChip[];
	label: string;
	allLabel: string;
	channel: string;
	getVehicle: ReturnType<typeof categoryVehicleReader>;
}) {
	const plain = <SubcategoryNav label={label} allLabel={allLabel} chips={chips} />;
	const { shelves } = await getVehicle();
	if (!shelves) return plain;
	const perShelf = setsPerShelf(shelves);
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "plp" });
	const counted = chips.map((chip) => {
		const count =
			chip.label === null
				? shelves.categoryOf.size
				: categoryFitmentKind(chip.baseSlug) !== null
					? perShelf.get(chip.id) ?? 0
					: null;
		return count === null
			? chip
			: { ...chip, vehicleCount: count, vehicleCountLabel: t("subcategoryVehicleSets", { count }) };
	});
	return <SubcategoryNav label={label} allLabel={allLabel} chips={counted} />;
}

/**
 * The parameter filters over the car's sets this listing can show: all the car's sets the channel sells on a family's
 * own listing, the ones on this shelf on a sub-shelf. None where a van's set is among them: the van shelf's cards take
 * their facts from Saleor's attributes, and its export load is the fitting kit's rating, never the basket's.
 */
async function vehicleSpecFiltersFor(
	shelves: VehicleSetShelves,
	shelf: { categoryId: string; familyRoot: boolean },
	searchParams: Record<string, string | string[] | undefined>,
) {
	if (shelf.categoryId === KARGO_CATEGORY_ID) return null;
	const inShelf = [...shelves.categoryOf].filter(
		([, category]) => shelf.familyRoot || category === shelf.categoryId,
	);
	if (inShelf.some(([, category]) => category === KARGO_CATEGORY_ID)) return null;
	const { dataset } = await loadFitmentDataset();
	// The cards print these facts only from a dataset within its date (`attachSetFacts`); the filters follow them.
	if (!dataset || isDatasetStale(dataset, Math.round(performance.timeOrigin + performance.now())))
		return null;
	const facts = productSetFacts(dataset);
	return vehicleSpecFilters(
		inShelf.map(([id]) => id),
		(id) => facts.get(id)?.facets,
		searchParams,
	);
}

/**
 * One page of the car's sets on the family's shelf, as cards, and how many it holds: what a sub-shelf with none of
 * them shows instead of an empty grid. `null` when the read failed (the notice then keeps its way to the family).
 */
async function readVehicleSetsElsewhere(
	familySaleorSlug: string,
	productIds: readonly string[],
	channel: string,
	locale: string,
): Promise<{ cards: ProductCardData[]; total: number } | null> {
	const lang = getLocaleConfigByLocale(locale).graphqlLanguageCode;
	const result = await lookupBySlug(
		locale,
		(data: ProductListByCategoryQuery) => data.category,
		(slugLang) =>
			executePublicGraphQL(ProductListByCategoryDocument, {
				variables: {
					slug: familySaleorSlug,
					channel,
					lang,
					slugLang,
					skipTranslations: isSourceLocale(locale),
					first: ProductsPerPage,
					filter: buildFilterVariables({ vehicleProductIds: [...productIds] }),
				},
				revalidate: 300,
			}),
	);
	if (!result.ok) {
		console.warn(`[Listing] the car's sets on ${familySaleorSlug} were not read:`, result.error.message);
		return null;
	}
	const category = result.data.category;
	if (!category?.products || !resolveExactLocaleCategory(category, locale)) return null;
	const products = category.products.edges.map((edge) => edge.node);
	const localized = resolveExactLocaleProducts(products, locale);
	const baseNames = baseNamesById(products);
	const cards = await attachSetFacts(
		localized.products.map((product) =>
			transformToProductCard(product, channel, locale, baseNames.get(product.id)),
		),
		locale,
	);
	return { cards: await withRatings(channel, cards), total: category.products.totalCount ?? 0 };
}

type ListingProduct = NonNullable<
	NonNullable<ProductListByCategoryQuery["category"]>["products"]
>["edges"][number]["node"];

type GroupedCategory = NonNullable<ProductListByCategoryGroupedQuery["category"]>;

/** One page of a category listing, however it was ordered. */
interface CategoryListing {
	category: Pick<
		Category,
		"id" | "name" | "slug" | "description" | "seoDescription" | "seoTitle" | "translation"
	>;
	products: ListingProduct[];
	totalCount: number;
	pageInfo: {
		hasNextPage: boolean;
		hasPreviousPage: boolean;
		startCursor?: string | null;
		endCursor?: string | null;
	};
	/** Accessories on this page, when the page is in the grouped order and the category also has main products. */
	accessoryIds: string[];
}

async function CategoryProducts({
	getVehicle,
	params: paramsPromise,
	searchParams: searchParamsPromise,
	categorySize,
	order,
	categoryId,
	familyRoot,
	familyShelf,
	vanShelf,
}: {
	getVehicle: ReturnType<typeof categoryVehicleReader>;
	params: PageProps["params"];
	searchParams: PageProps["searchParams"];
	/** The category count already read for this channel, before filtering. */
	categorySize: number;
	order?: CarrierOrder;
	/** Saleor's id of this category. */
	categoryId: string;
	/** This is a family's own listing ("Všetko" in the row), which holds every sub-shelf's products. */
	familyRoot: boolean;
	/**
	 * The family this shelf is a sub-shelf of, when the programme covers that family: its name, its channel-relative
	 * path, and the slugs Saleor and the cache know it by.
	 */
	familyShelf: { name: string; path: string; saleorSlug: string; baseSlug: string } | null;
	/** The van shelf's chip in this family's row, when this page is another shelf of the family. */
	vanShelf: CategoryChip | null;
}) {
	const [params, searchParams] = await Promise.all([paramsPromise, searchParamsPromise]);
	const baseSlug = baseSlugOf(params);
	const saleorSlug = saleorSlugOf(params);

	const sortBy = buildSortVariables(searchParams.sort);
	// Neither panel read depends on the selected car or tyres. Start both now.
	// Only the fallback grouping below needs the split from the facets. Start the
	// list as soon as its own order is known, even on a cold category.
	const pricesRead = getCategoryPriceBands(saleorSlug, params.channel, categorySize > READ_ALL_LIMIT).catch(
		(error: unknown) => {
			console.warn(
				`[Listing] price filter left out for ${saleorSlug}:`,
				error instanceof Error ? error.message : error,
			);
			return null;
		},
	);
	// Keep the warm path synchronous at the client boundary.
	let pricesReady = false;
	void pricesRead.then(() => {
		pricesReady = true;
	});
	const facetsRead = getCategoryFacets(saleorSlug, params.channel, categorySize).catch((error: unknown) => {
		console.warn(
			`[Listing] maker and volume filters left out for ${saleorSlug}:`,
			error instanceof Error ? error.message : error,
		);
		return null;
	});
	const groupsRead = sortBy || order ? null : getProductTypeGroups().catch(() => null);
	// Answers `null` at once while ordering by ratings is off for this market.
	const ratedRead = ratedOrder(params.channel);

	// Two questions about what fits the shopper, each asked only of the shelf it belongs to: the car on a roof-rack
	// shelf, the tyre size on the snow-chain shelf. A shelf is never both, so at most one of them narrows the list.
	const [{ filter: vehicleFilter, shelves: carSets }, tyreFilter] = await Promise.all([
		getVehicle(),
		resolveTyreListingFilter(
			tyreFilterRequestOf(searchParams.tyres),
			{ categorySlug: baseSlug, channel: params.channel },
			tyreSizeParamOf(searchParams.tyreSize),
		),
	]);
	// Which of the car's sets this channel sells, and on which shelf: the parameter filters speak only for those
	// on this shelf, and a van's sets on the van shelf get a line of their own.
	const specs =
		vehicleFilter.state === "active" && carSets
			? await vehicleSpecFiltersFor(carSets, { categoryId, familyRoot }, searchParams)
			: null;
	const volume = volumeBand(searchParams.volume);
	const brandSlugs = parseBrandParam(searchParams.brand);
	let filter = buildFilterVariables({
		priceRange: searchParams.price,
		vehicleProductIds:
			specs?.active === true
				? specs.matching.length > 0
					? [...specs.matching]
					: [NO_PRODUCTS_SENTINEL_ID]
				: vehicleFilterIds(vehicleFilter) ?? tyreFilterIds(tyreFilter),
		brandSlugs,
		volumeRange: volume ? volumeRange(volume) : null,
	});
	const locale = getLocaleFromChannel(params.channel);
	const lang = getLocaleConfigByLocale(locale).graphqlLanguageCode;

	const groups = await groupsRead;

	const failed = (result: Parameters<typeof upstreamError>[0], scope: string): never => {
		// This runs in a NESTED Suspense, after CategoryHero has already streamed —
		// so the outer lookup has just proved the category exists. Calling notFound()
		// on a transport failure here painted 404 content underneath a hero for a
		// category that is demonstrably there. An error is an error.
		logUpstreamError(scope, upstreamError(result), { slug: baseSlug, channel: params.channel });
		throw new Error(`category product list failed for ${baseSlug}: ${result.error.message}`);
	};

	// The buyers' ratings order or narrow the whole result, before it is cut into pages. When the CMS or Saleor
	// cannot say which products are rated, the listing is the one without that order and filter, never an empty one.
	const ratedRow = await ratedRead;
	const rated = ratedRow?.items?.length ? { copy: ratedRow.copy, items: ratedRow.items } : null;
	const byRating = searchParams.sort === "rating";
	const fourUp = searchParams.rating === "4";
	let ratings: RatedMatches | null = null;
	const parts =
		order || groups
			? [
					listingGroupFilter(filter, groups?.main ?? [], order?.groups.main),
					listingGroupFilter(filter, groups?.accessories ?? [], order?.groups.accessories),
				]
			: [];
	if (rated && (byRating || fourUp)) {
		ratings = await matchRated(
			{ slug: saleorSlug, channel: params.channel },
			fourUp ? atLeast(4, rated.items) : rated.items,
			{ all: filter, main: parts[0], accessories: parts[1] },
		);
	}
	const ratingWords = rated && (ratings || !(byRating || fourUp)) ? rated.copy : null;
	const ratingsNotice = (byRating || fourUp) && !ratings ? ratedRow?.copy.unavailable : undefined;
	if (fourUp && ratings) {
		filter = { ...filter, ids: ratings.ranked.length ? [...ratings.ranked] : [NO_PRODUCTS_SENTINEL_ID] };
	}

	let listing: CategoryListing | null = null;
	let openingMainPage = false;

	if (byRating && ratings && ratings.ranked.length > 0) {
		const { ranked, totals } = ratings;
		// The unrated products keep the listing's own order: main products first, where the two groups are whole.
		const segments = parts.length && totals.main + totals.accessories === totals.all ? parts : [filter];
		const pages = async (
			narrowed: ReturnType<typeof buildFilterVariables>,
			window: { first?: number; after?: string | null; last?: number; before?: string | null },
		) => {
			const result = await lookupBySlug(
				locale,
				(data: ProductListByCategoryQuery) => data.category,
				(slugLang) =>
					executePublicGraphQL(ProductListByCategoryDocument, {
						variables: {
							slug: saleorSlug,
							channel: params.channel,
							lang,
							slugLang,
							skipTranslations: isSourceLocale(locale),
							...window,
							filter: narrowed,
						},
						revalidate: 300,
					}),
			);
			if (!result.ok) return failed(result, "category-products");
			ratedCategory ??= result.data.category;
			return result.data.category?.products ?? notFound();
		};
		let ratedCategory: ProductListByCategoryQuery["category"];
		const page = await loadRatedPage<ListingProduct>(
			{
				ranked,
				total: fourUp ? ranked.length : totals.all,
				scope: JSON.stringify(segments),
				segments: fourUp ? 0 : segments.length,
				readProducts: async (ids) =>
					(await pages({ ...filter, ids: [...ids] }, { first: ids.length })).edges.map(({ node }) => node),
				readSegment: (segment, window) => pages(segments[segment], window),
			},
			ProductsPerPage,
			searchParams,
		);
		if (ratedCategory) {
			listing = {
				category: ratedCategory,
				products: [...page.items],
				totalCount: page.totalCount,
				pageInfo: page.pageInfo,
				accessoryIds: [],
			};
		}
	}

	if (!listing && !sortBy && (order || groups)) {
		// Split the whole filtered result before cursor pagination. An incomplete or
		// large shelf keeps the original type-based groups and their count guard.
		const ids = order?.groups ?? (await facetsRead)?.productGroups;
		// Brand and price filters must still be evaluated over the entire category by Saleor.
		const useFamilyOrder = !filter && hasCarrierPriority(baseSlug);
		const slots = useFamilyOrder ? order?.slots : undefined;
		const mainFilter = listingGroupFilter(filter, groups?.main ?? [], ids?.main);
		const accessoriesFilter = listingGroupFilter(filter, groups?.accessories ?? [], ids?.accessories);
		// For a single maker, a complete panel read can predict the exact
		// accessory window. Give the local cache one turn, never wait on a cold
		// Saleor read. All filters, counts and ordering still come from Saleor.
		const brandOnly =
			brandSlugs.length === 1 && !searchParams.cursor && !filter?.ids && !filter?.price && !volume;
		const hint = brandOnly
			? (
					await Promise.race([facetsRead, new Promise<null>((resolve) => setTimeout(resolve, 0, null))])
				)?.brandGroups?.find(({ slug }) => slug === brandSlugs[0])
			: undefined;
		const accessoryHint =
			hint && hint.main < ProductsPerPage && hint.accessories > 0
				? Math.min(hint.accessories, ProductsPerPage - hint.main)
				: undefined;
		const outcome = await loadGroupedPage(
			parseGroupPosition(isRatedCursor(searchParams.cursor) ? {} : searchParams),
			ProductsPerPage,
			async (request) => {
				const ranked = carrierWindow(slots, request.main);
				const main = ranked ? { first: ranked.ids.length } : request.main;
				const result = await lookupBySlug(
					locale,
					(data: ProductListByCategoryGroupedQuery) => data.category,
					(slugLang) =>
						executePublicGraphQL(ProductListByCategoryGroupedDocument, {
							variables: {
								slug: saleorSlug,
								channel: params.channel,
								lang,
								slugLang,
								skipTranslations: isSourceLocale(locale),
								mainFirst: main.first,
								mainAfter: main.after ?? null,
								mainLast: main.last,
								mainBefore: main.before ?? null,
								mainFilter: ranked ? { ids: ranked.ids } : mainFilter,
								// Known final carrier window: fill the remaining slots in this same request.
								accessoriesFirst:
									ranked && request.main.first && ranked.ids.length < request.main.first
										? request.main.first - ranked.ids.length
										: request.main.first === ProductsPerPage && accessoryHint
											? accessoryHint
											: request.accessories.first,
								accessoriesAfter: request.accessories.after ?? null,
								accessoriesLast: request.accessories.last,
								accessoriesBefore: request.accessories.before ?? null,
								accessoriesFilter,
								allFilter: filter ?? null,
							},
							revalidate: 300,
						}),
				);
				if (!result.ok) return failed(result, "category-products");
				const category: GroupedCategory | null | undefined = result.data.category;
				if (!category?.main || !category.accessories) return null;
				return {
					category,
					main: ranked?.restore(category.main) ?? category.main,
					accessories: category.accessories,
					all: category.all?.totalCount ?? 0,
				};
			},
		);

		if (outcome.status === "not-found") notFound();
		if (outcome.status === "incomplete") {
			// A catalogue change between pages can invalidate the saved groups. A grouped cursor
			// cannot resume in Saleor's native order, so moving forward can return to page one below.
			console.warn(
				`[Listing] grouped order skipped for ${baseSlug}: main ${outcome.main} + accessories ${outcome.accessories} ≠ ${outcome.all}`,
			);
		} else {
			const { page, category } = outcome;
			const headed = page.totals.main > 0 && page.totals.accessories > 0;
			// If no recommended model is available, a second brand-based shuffle
			// must not bring an unavailable carrier back to the front.
			openingMainPage = !useFamilyOrder && !page.pageInfo.hasPreviousPage && page.items[0]?.group === "main";
			listing = {
				category,
				products: page.items.map((item) => item.node),
				totalCount: page.totals.main + page.totals.accessories,
				pageInfo: page.pageInfo,
				accessoryIds: headed
					? page.items.filter((item) => item.group === "accessories").map((item) => item.node.id)
					: [],
			};
		}
	}

	if (!listing) {
		// A cursor from the grouped or the rated order means nothing to Saleor's own: start from the top.
		const paginationVariables = getPaginatedListVariables({
			params: isGroupCursor(searchParams.cursor) || isRatedCursor(searchParams.cursor) ? {} : searchParams,
		});
		const result = await lookupBySlug(
			locale,
			(data: ProductListByCategoryQuery) => data.category,
			(slugLang) =>
				executePublicGraphQL(ProductListByCategoryDocument, {
					variables: {
						slug: saleorSlug,
						channel: params.channel,
						lang,
						slugLang,
						skipTranslations: isSourceLocale(locale),
						...paginationVariables,
						sortBy,
						filter,
					},
					revalidate: 300,
				}),
		);
		if (!result.ok) return failed(result, "category-products");
		const category = result.data.category;
		if (!category?.products) notFound();
		listing = {
			category,
			products: category.products.edges.map((edge) => edge.node),
			totalCount: category.products.totalCount ?? 0,
			pageInfo: category.products.pageInfo,
			accessoryIds: [],
		};
	}

	if (!resolveExactLocaleCategory(listing.category, locale)) {
		notFound();
	}

	const localized = resolveExactLocaleProducts(listing.products, locale);

	// What each set on this shelf is FOR — the roof and the years, from the source's own application
	// and not from the title — and the parameters of the set itself. Only on a shelf the programme
	// covers, and only for a product the dataset names; every other card is untouched. Statements
	// about the set, never "fits": they read the same with a car chosen and without one.
	const baseNames = baseNamesById(listing.products);
	const cards = localized.products.map((product) =>
		transformToProductCard(product, params.channel, locale, baseNames.get(product.id)),
	);
	// Keep vehicle/tyre selections and manual sort orders exactly as returned.
	const fitmentKind = categoryFitmentKind(baseSlug);
	const baseCards =
		openingMainPage && fitmentKind !== "roof-rack-set" && !filter?.ids
			? firstBrandChoices(cards, listing.accessoryIds)
			: cards;
	const factCards = fitmentKind ? await attachSetFacts(baseCards, locale) : baseCards;
	// On the snow-chain shelf each card also says whether it fits the size the shopper gave, in the product page's own
	// words; with no size, or on any other shelf, the cards are untouched.
	const productCards = await withRatings(
		params.channel,
		attachTyreFit(factCards, tyreFilterSize(tyreFilter), tyreFilterAnswers(tyreFilter)),
	);

	// Only the catalogue knows whether a verified set is on sale. When the car's whole list is
	// hidden or withdrawn, say that, instead of an empty grid under "overené pre …".
	const settled = settleVehicleFilter(vehicleFilter, listing, searchParams, familyShelf);

	// A sub-shelf with none of the car's sets is not a dead end: the car's sets on the family's shelf are listed
	// here, one page of them, under a line that says where they come from. When the family's shelf sells none of
	// them either, the truth is "not on sale", and that is what the page says.
	let elsewhere: { cards: ProductCardData[]; total: number } | null = null;
	let shownFilter: VehicleFilterState = settled;
	if (settled.state === "other-shelf" && vehicleFilter.state === "active" && familyShelf) {
		elsewhere = await readVehicleSetsElsewhere(
			familyShelf.saleorSlug,
			vehicleFilter.productIds,
			params.channel,
			locale,
		);
		shownFilter =
			elsewhere && elsewhere.total === 0
				? { state: "not-on-sale", vehicleLabel: settled.vehicleLabel, isDemo: settled.isDemo }
				: {
						...settled,
						here: listing.category.name,
						listed: elsewhere?.cards.length ?? 0,
						total: elsewhere?.total ?? 0,
					};
	}

	// A van's sets on the van shelf, said on the family's other shelves while the list is the car's.
	const vanSets =
		vanShelf && carSets && vehicleFilter.state === "active"
			? setsPerShelf(carSets).get(KARGO_CATEGORY_ID) ?? 0
			: 0;

	// The parameter filters for the panel, worded as the cards word the same facts.
	const tSpecs =
		specs && specs.filters.length > 0 ? await getTranslations({ locale, namespace: "configurator" }) : null;
	const specPanel: SpecFilterGroup[] =
		specs && tSpecs
			? specs.filters.map((group) => ({
					param: group.key,
					title: specTitle(group.key, tSpecs),
					options: group.options.flatMap((option) => {
						const label = specValueLabel(group.key, option.value, tSpecs);
						return label
							? [{ value: option.value, label, count: option.count, selected: option.selected }]
							: [];
					}),
				}))
			: [];

	const [facets, t] = await Promise.all([facetsRead, getTranslations({ locale, namespace: "plp" })]);
	// A tyre-filtered shelf never displays shelf-wide counts next to a handful of matching sets.
	const brands = tyreFilter.state === "active" ? [] : facets?.brands ?? [];
	const volumes = tyreFilter.state === "active" ? [] : facets?.volumes ?? [];
	const formatPrices = (bands: Awaited<typeof pricesRead>): PriceFilter | null =>
		bands?.boundaries.length
			? {
					currency: bands.currency,
					ranges: priceRangeOptions(bands.boundaries, priceBandFormatter(locale, bands.currency), {
						under: (max) => t("priceUnder", { max }),
						between: (min, max) => t("priceBetween", { min, max }),
						over: (min) => t("priceOver", { min }),
					}),
				}
			: null;
	// Only the last section of an existing panel may arrive later. If prices determine
	// the grid width or the text of an active chip, resolve them before rendering.
	const streamPrices =
		!pricesReady &&
		searchParams.price === undefined &&
		(brands.length > 0 || volumes.length > 0 || specPanel.length > 0);

	return (
		<>
			<div className="max-w-page mx-auto w-full px-4 pt-4 empty:hidden sm:px-6 lg:px-8">
				<VehicleListingFilter
					channel={params.channel}
					filter={shownFilter}
					// categoryUrlFor(), not a hand-built `/categories/…`: a catalogue category now
					// lives at the root, and this path is what every vehicle-filter link is
					// built from. Hard-coding the retired shape would make each filter click a
					// 308 hop, and would reintroduce exactly the two-places-one-slug drift the
					// catalogue was created to end.
					basePath={categoryUrlFor(params.channel, baseSlug)}
					searchParams={searchParams}
				/>
				{vanShelf && vanSets > 0 && shownFilter.state === "active" ? (
					<VanShelfHint
						channel={params.channel}
						vehicleLabel={shownFilter.vehicleLabel}
						category={vanShelf.name}
						count={vanSets}
						href={vanShelf.href}
					/>
				) : null}
				<TyreListingFilter
					channel={params.channel}
					filter={tyreFilter}
					basePath={categoryUrlFor(params.channel, baseSlug)}
					searchParams={searchParams}
				/>
			</div>
			{/* The snow-chain shelf by model, before a shopper has said anything: no tyre size, and the listing as it
			    opens (no page, order or filter of their own). Its own boundary, so the products never wait for it. */}
			{tyreFilter.state === "no-size" && isUntouchedListing(searchParams) ? (
				<Suspense fallback={<TyreFamilyDirectory channel={params.channel} loading />}>
					<TyreFamilyDirectory channel={params.channel} />
				</Suspense>
			) : null}
			{elsewhere && familyShelf && shownFilter.state === "other-shelf" ? (
				<VehicleShelfElsewhere
					channel={params.channel}
					products={elsewhere.cards}
					total={elsewhere.total}
					familyName={familyShelf.name}
					familyPath={familyShelf.path}
					itemList={{ id: `category:${familyShelf.baseSlug}`, name: familyShelf.name }}
				/>
			) : null}
			<CategoryPageClient
				products={productCards}
				// The list events of the measurement name the shelf by its base slug and base (Slovak) name, the same in
				// every market (`lib/analytics/ecommerce.ts`).
				itemList={{ id: `category:${baseSlug}`, name: listing.category.name }}
				totalCount={listing.totalCount}
				localeDropped={localized.dropped}
				pageInfo={listing.pageInfo}
				priceFilter={streamPrices ? null : formatPrices(await pricesRead)}
				deferredPrices={streamPrices ? pricesRead.then(formatPrices) : undefined}
				accessoryIds={listing.accessoryIds}
				fitFilterEmpty={
					shownFilter.state === "empty" ||
					shownFilter.state === "not-on-sale" ||
					shownFilter.state === "other-shelf" ||
					tyreFilter.state === "empty"
				}
				// The family's shelves are the row of chips over the listing, which counts the car's sets when the list
				// is the car's; the panel no longer repeats them.
				categoryLinks={null}
				specFilters={specPanel}
				brandFacets={brands}
				volumeFacets={volumes}
				ratingsNotice={ratingsNotice}
				ratings={
					ratingWords
						? {
								sort: ratingWords.bestRated,
								filter: ratingWords.filter,
								fourUp: ratingWords.fourUp,
								note:
									[byRating && ratingWords.orderNote, fourUp && ratingWords.filterNote]
										.filter(Boolean)
										.join(" ") || null,
							}
						: null
				}
			/>
		</>
	);
}

/** The listing exactly as it opens: the shopper has not paged, ordered or filtered it. */
const LISTING_STATE_PARAMS = [
	"cursor",
	"direction",
	"sort",
	"price",
	"brand",
	"volume",
	"rating",
	"colors",
	"sizes",
];
function isUntouchedListing(searchParams: Record<string, string | string[] | undefined>): boolean {
	return LISTING_STATE_PARAMS.every((name) => searchParams[name] === undefined);
}

function PageSkeleton() {
	return (
		<div className="animate-skeleton-delayed opacity-0">
			<div className="bg-surface-muted px-4 py-12 sm:px-6 lg:px-8">
				<div className="mx-auto max-w-7xl">
					<div className="bg-surface-secondary h-8 w-48 animate-pulse rounded-sm" />
					<div className="bg-surface-secondary mt-3 h-4 w-96 max-w-full animate-pulse rounded-sm" />
				</div>
			</div>
			<ProductsGridSkeleton />
		</div>
	);
}

function ProductsGridSkeleton() {
	return (
		<div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6">
				{Array.from({ length: 6 }).map((_, i) => (
					<div key={i} className="animate-pulse">
						<div className="bg-surface-muted mb-4 aspect-[3/2] rounded-sm sm:aspect-[5/4]" />
						<div className="space-y-1.5">
							<div className="bg-surface-muted h-4 w-3/4 rounded-sm" />
							<div className="bg-surface-muted h-4 w-1/2 rounded-sm" />
						</div>
					</div>
				))}
			</div>
		</div>
	);
}
