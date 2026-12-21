import { Suspense } from "react";
import { type Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { categoryUrlFor } from "@/config/category-routes";
import { getLocaleFromChannel } from "@/config/locale";
import { REVERSE_MAP, marketHref } from "@/lib/channel-map";
import { cn } from "@/lib/utils";
import { buildCanonicalUrl, counterpartAlternates, type MarketCounterpart } from "@/lib/seo/hreflang";
import { marketOpenGraph } from "@/lib/seo/metadata";
import { liveMarkets } from "@/lib/market-state";
import {
	indexabilityOf,
	isCatalogPreviewEnabled,
	isPubliclyVisible,
	visibilityOf,
} from "@/lib/catalog-content/publication";
import { canonicalCatalogPath } from "@/lib/catalog-content/category-aliases";
import { copyLinkable } from "@/lib/catalog-content/copy-links";
import { catalogRedirectTarget } from "@/lib/catalog-content/redirects";
import {
	catalogLanguageForChannel,
	catalogLanguageForMarket,
	loadCatalogView,
	resolveVehiclePath,
} from "@/lib/catalog-content/resolve";
import { retiredVehiclePageHref } from "@/lib/catalog-content/retired-page";
import { generationChoices, neighboursOf } from "@/lib/catalog-content/generation-choice";
import { generationPickerLayout } from "@/lib/catalog-content/generation-picker-layout";
import { plainLead, splitContent } from "@/lib/catalog-content/text";
import { type CatalogNode, type CatalogTree, ancestorsOf, nodeLabel } from "@/lib/catalog-content/tree";
import {
	vehiclePageAddress,
	vehiclePageLinkable,
	vehicleTrailSteps,
} from "@/lib/catalog-content/vehicle-trail";
import { resolveFitmentOffers, uniqueProductRefs } from "@/lib/fitment/offers";
import { datasetMakeNames } from "@/lib/fitment/set-title";
import { productSetFacts } from "@/lib/fitment/set-facts";
import { setVehicleOf, type SetVehicle } from "@/lib/fitment/set-vehicle";
import { offerFitsByProduct, productionYearsOf } from "@/lib/fitment/offer-fit";
import {
	applicationsForView,
	parseVehicleView,
	yearsOnOffer,
	type ViewSearch,
} from "@/lib/fitment/vehicle-view";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { addressView, cardFits, pageSelection, settleView } from "@/lib/fitment/vehicle-page-fit";
import { Breadcrumbs, type BreadcrumbItem } from "@/ui/components/breadcrumbs";
import { ContentBlocks } from "@/ui/components/catalog/content-blocks";
import { GenerationPicker, GenerationPickerView } from "@/ui/components/catalog/generation-picker";
import { CatalogOfferList } from "@/ui/components/catalog/offer-list";
import { MarketSwitchTargets } from "@/ui/components/header/market-switch-targets";
import { CategoryHero } from "@/ui/components/plp/category-hero";
import { RouteLoading } from "@/ui/components/route-loading";
import { tyreRouteOf } from "@/lib/tyre-size/size-page-route";
import { TyrePageView, tyrePageMetadata } from "./tyre-page";

/**
 * The vehicle category pages: `/sk/stresne-nosice/[make]/[model]/[generation]`.
 *
 * Three levels and no more. A year or a roof type refines the choice INSIDE a generation
 * page; neither becomes its own page, because that would be tens of thousands of pages
 * saying nearly the same thing. They are parameters of the generation page (`?year=2024&roof=flush-rails`,
 * `lib/fitment/vehicle-view.ts`): the address can be saved and sent and shows everybody the same
 * sets, and the canonical address stays the page without them, so nothing new is indexed.
 *
 * The vehicle is whatever the URL names. It is deliberately NOT the car saved in the
 * visitor's Garage: a public category has to say the same thing to everyone, and someone
 * arriving at the T-Roc page from a search result must not be shown an Octavia's offer
 * because they once saved one.
 */

type Params = {
	params: Promise<{ channel: string; slug: string; vehicle: string[] }>;
	searchParams?: Promise<ViewSearch>;
};

async function resolve(channel: string, categorySlug: string, vehicle: string[]) {
	// This market's own language, so `/de/...` reads the German artifact and never the
	// Slovak one. A market with no mapped language, or no artifact, resolves nothing.
	const language = catalogLanguageForChannel(channel);
	if (!language) return null;

	// `params.channel` is the SALEOR channel (`sk-eur`); the content target is the market (`sk`).
	const market = REVERSE_MAP[channel] ?? channel;
	const view = await loadCatalogView(language, market);
	if (!view.ready) return null;
	const node = resolveVehiclePath(view.tree, categorySlug, vehicle, channel);
	if (!node?.page) return null;

	const visibility = visibilityOf(node.page);
	// Preview is an explicit server-side mode, never a query parameter: a public
	// parameter that switches off a publication gate is not a gate.
	if (!visibility.visible && !isCatalogPreviewEnabled()) return null;

	return {
		view,
		node,
		page: node.page,
		locale: getLocaleFromChannel(channel),
		// `params.channel` is the SALEOR channel (`sk-eur`). Every public URL uses the
		// market segment (`sk`), so a canonical or a link built from the raw param points
		// at a path that does not exist. Caught by reading the served HTML, not by tsc.
		market,
		published: visibility.visible,
	};
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
	const { channel, slug, vehicle } = await params;
	// Below the snow-chain shelf the address names a tyre size or a rim, not a car (`tyre-page.tsx`).
	const tyre = tyreRouteOf(channel, slug, vehicle);
	if (tyre.status === "page") return tyrePageMetadata(channel, tyre.page);
	if (tyre.status === "absent") return { robots: { index: false, follow: false } };
	const resolved = await resolve(channel, slug, vehicle);
	if (!resolved) return { robots: { index: false, follow: false } };

	const { view, node, page, market } = resolved;
	// The market's spelling of the path, not the artifact's: a page CFM publishes abroad under the Slovak root
	// (`/stresne-nosice/…` in the Italian catalogue) is served at `/it/barre-portatutto/…`, and the Slovak
	// spelling is a 301 there. Unchanged for every page under the market's root.
	const canonical = buildCanonicalUrl(market, canonicalCatalogPath(market, page.urlPath));
	const indexable = indexabilityOf(page).indexable;

	return {
		// Never undefined: a page with no text in this language carries no metaTitle and no
		// h1, and a document with no <title> at all is a defect in a browser tab and a
		// screen reader long before it is one in a search result.
		title: page.metaTitle ?? page.h1 ?? vehicleDisplayName(view.tree, node),
		description: page.metaDescription,
		alternates: {
			canonical,
			// Only markets where this vehicle's page is published, indexable and has text in that
			// market's language — and only when this page is itself one of them. See
			// `vehicleCounterparts`; while `sk` is the only live market this is always empty.
			...(indexable
				? { languages: counterpartAlternates(market, await vehicleCounterparts(node.vehicleId)) }
				: {}),
		},
		openGraph: marketOpenGraph(channel, canonical),
		// Absent, not `undefined`, for an indexable page: a present-but-undefined `robots`
		// erases the root's `index, follow, max-image-preview:large` instead of inheriting
		// it — see the market layout.
		...(indexable ? {} : { robots: { index: false, follow: true } }),
	};
}

/**
 * The same vehicle's page in every LIVE market that can serve it indexably, joined on
 * `vehicleId` — never on the URL, which is localized (`/stresni-nosice/…`) or, for a page that has
 * no text in that language yet, the artifact's Slovak path. A market whose artifact has no text for the vehicle, or
 * holds the page back, is simply not a counterpart.
 */
async function vehicleCounterparts(vehicleId: string): Promise<MarketCounterpart[]> {
	const counterparts: MarketCounterpart[] = [];
	for (const market of liveMarkets()) {
		const language = catalogLanguageForMarket(market);
		if (!language) continue;
		const view = await loadCatalogView(language, market);
		if (!view.ready) continue;
		const page = view.tree.byVehicleId.get(vehicleId)?.page;
		if (page && indexabilityOf(page).indexable)
			counterparts.push({ market, path: canonicalCatalogPath(market, page.urlPath) });
	}
	return counterparts;
}

/**
 * The same vehicle's page in each live market — joined on vehicleId, never the localized URL —
 * for the header's market switcher. A market without an indexable page for it sends the
 * visitor to that market's home instead of to a path its proxy does not route.
 */
async function VehicleSwitchTargets({ vehicleId }: { vehicleId: string }) {
	const counterparts = await vehicleCounterparts(vehicleId);
	return (
		<MarketSwitchTargets paths={Object.fromEntries(counterparts.map(({ market, path }) => [market, path]))} />
	);
}

function tileHref(channel: string, node: CatalogNode): string {
	// A node with no page in this language carries the fitment dataset's Slovak path; link the
	// market's own spelling, not a 301 to it.
	return vehiclePageAddress(channel, node);
}

/**
 * A readable name for a vehicle, from the tree rather than the copy.
 *
 * Needed because a page with no text in a language has NOTHING from CFM: measured on the
 * 2026-09-12 German artifact, `h1`, `metaTitle`, `metaDescription` and `navName` are all
 * `null` on the four pages without German text. Rendered literally that is a heading of
 * "F10" and — worse — no `<title>` element at all.
 *
 * The tree still knows the vehicle, so the chain is rebuilt from it: "BMW rad 5 F10".
 * Brand and model names are proper nouns and identical in every language, so this needs no
 * translation and invents nothing. It is deliberately NOT dressed up with a category word
 * like "Dachträger": that word would have to come from somewhere, and guessing it is how a
 * German page ends up with a Slovak noun in its title.
 */
function vehicleDisplayName(tree: CatalogTree, node: CatalogNode): string {
	return [...ancestorsOf(tree, node), node]
		.map((step) => step.name)
		.filter(Boolean)
		.join(" ");
}

function ChildTiles({ channel, nodes }: { channel: string; nodes: readonly CatalogNode[] }) {
	if (nodes.length === 0) return null;
	return (
		<ul className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
			{nodes.map((child) => (
				<li key={child.vehicleId}>
					<Link
						href={tileHref(channel, child)}
						className="border-border-default hover:border-action-primary bg-surface-primary flex h-full flex-col rounded-lg border p-4 transition-colors"
					>
						<span className="text-text-primary font-medium break-words">{nodeLabel(child)}</span>
						{child.kind === "generation" && child.productionYearFrom ? (
							<span className="text-text-tertiary mt-1 text-sm">
								{child.productionYearFrom}
								{child.productionYearTo ? `–${child.productionYearTo}` : "+"}
							</span>
						) : null}
					</Link>
				</li>
			))}
		</ul>
	);
}

/** The other generations a car from this one's first or last year can be: a way across for whoever landed on the wrong one. */
function NeighbourNote({ neighbours }: { neighbours: readonly { href: string; text: string }[] }) {
	if (neighbours.length === 0) return null;
	return (
		<ul className="mt-1 flex flex-col text-sm sm:flex-row sm:flex-wrap sm:gap-x-6">
			{neighbours.map(({ href, text }) => (
				<li key={href}>
					<Link
						href={href}
						prefetch={false}
						rel="nofollow"
						className="text-brand focus-visible:ring-ring inline-flex min-h-11 items-center rounded-xs font-semibold underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden sm:min-h-8"
					>
						{text}
					</Link>
				</li>
			))}
		</ul>
	);
}

function OfferSkeleton({ title }: { title: string }) {
	return (
		<section className="mt-8">
			<h2 className="text-text-primary text-lg font-semibold">{title}</h2>
			{/* As tall as the first cards: a low box let the advice and the footer show and then pushed them away. */}
			<div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
				{Array.from({ length: 4 }, (_, i) => (
					<div key={i} className="bg-surface-muted h-[30rem] animate-pulse rounded-lg" />
				))}
			</div>
		</section>
	);
}

/**
 * The offer, and ONLY the offer, is dynamic.
 *
 * It has to be. Price, availability and publication are per-channel live data, and this
 * route is partially prerendered — so without a Suspense boundary the listing is computed
 * once at build time, on a host that cannot reach Saleor, and that answer is replayed to
 * every visitor. Measured before this boundary existed: a fresh request made no Saleor
 * call at all and served a baked "could not load" state.
 *
 * The editorial text and the tiles stay in the prerendered shell, which is what keeps the
 * article in the HTML without an interaction and the page fast.
 */
async function Offers({
	vehicleId,
	channel,
	locale,
	path,
	search,
}: {
	vehicleId: string;
	channel: string;
	locale: string;
	/** The address of the page that lists these sets, without parameters. */
	path: string;
	/** The page's parameters. Read here, inside the dynamic part, so the shell stays prerendered. */
	search?: Promise<ViewSearch>;
}) {
	const language = catalogLanguageForChannel(channel);
	if (!language) return null;

	const view = await loadCatalogView(language, REVERSE_MAP[channel] ?? channel);
	if (!view.ready) return null;

	const every = view.tree.applicationsOf.get(vehicleId) ?? [];
	if (every.length === 0) return null;

	// The year and the roof the address names. The year narrows the applications here, so the sets
	// asked of Saleor, the facts on the cards and the counts beside each roof are that year's; the
	// roof is narrowed by the list, which still has to count the other roofs.
	const generation = view.tree.byVehicleId.get(vehicleId);
	const span = { from: generation?.productionYearFrom, to: generation?.productionYearTo };
	// The parameters first: they are request data, and the clock is read only after them.
	const asked = (await search) ?? {};
	const currentYear = new Date().getUTCFullYear();
	const fitment = await loadFitmentDataset();
	const dataset = fitment.dataset;
	// The other answers (doors, glass roof, body, roof height, month) as this generation reads them, and the
	// applications that hold for all of them at once. A set none of whose applications holds is not listed.
	const read = parseVehicleView(asked, span, currentYear);
	const chosen = settleView(dataset, vehicleId, read);
	const applications = applicationsForView(every, chosen);

	const offers = await resolveFitmentOffers(uniqueProductRefs([...applications]), channel, locale, {
		dataset,
	});
	// What each card may do for the car the address names: the resolver's verdict for the whole selection,
	// the same gate the cart applies. No year, no roof or an open question leaves the card a link to the set.
	const cards = cardFits(
		dataset,
		pageSelection(dataset, vehicleId, chosen),
		applications,
		offers.offers,
		chosen.roof,
	);
	// The car of this page's applications, named the shop's way, for the sets whose names say it.
	const vehicles = dataset
		? [...new Set(applications.map((application) => application.generationId))]
				.map((generationId) => setVehicleOf(dataset, generationId, language))
				.filter((vehicle): vehicle is SetVehicle => vehicle !== null)
		: undefined;
	// The roof and the years each set is made for, from its own application: this page lists the
	// whole generation, so without them the sets of every roof and every window read alike.
	return (
		<CatalogOfferList
			offers={offers}
			channel={channel}
			locale={locale}
			makes={dataset ? datasetMakeNames(dataset) : undefined}
			vehicles={vehicles}
			facts={dataset ? productSetFacts(dataset) : undefined}
			cards={cards}
			fits={offerFitsByProduct(applications, undefined, dataset ? productionYearsOf(dataset) : undefined)}
			view={{ ...addressView(chosen, read), years: yearsOnOffer(every, span, currentYear), path }}
		/>
	);
}

/**
 * Its own boundary: `params` names a vehicle no build enumerates, so reading them is
 * request-time, and the layout no longer wraps the page in one — see
 * `app/[channel]/(main)/layout.tsx`.
 */
export default function Page(props: Params) {
	return (
		<Suspense fallback={<RouteLoading />}>
			<VehiclePage {...props} />
		</Suspense>
	);
}

async function VehiclePage({ params, searchParams }: Params) {
	const { channel, slug, vehicle } = await params;
	// The snow-chain shelf has no vehicle pages: a path below it is a tyre-size page or nothing.
	const tyre = tyreRouteOf(channel, slug, vehicle);
	if (tyre.status === "page") return <TyrePageView channel={channel} page={tyre.page} />;
	if (tyre.status === "absent") notFound();

	const resolved = await resolve(channel, slug, vehicle);
	if (!resolved) {
		// A page CFM merged into another one (a duplicate generation) keeps answering for the old
		// link: the visitor lands on the page that remained instead of on a not-found body.
		const moved = await retiredVehiclePageHref(channel, slug, vehicle);
		if (moved) permanentRedirect(moved);
		notFound();
	}

	const { view, node, page, locale, market, published } = resolved;
	const { top, body } = splitContent(page);
	// Explicit locale, as `products/page.tsx` does: this shell is prerendered, and the
	// market is known here from the channel, not from a request.
	const t = await getTranslations({ locale });

	/**
	 * Never emit a link to a page this same application will refuse to serve (`copy-links.ts`).
	 *
	 * Before publication every page was `draft`, so nothing rendered and nothing could
	 * link anywhere. The 2026-09-12 delivery published 1 474 and held one back, and that
	 * one is a MODEL — `/stresne-nosice/lynk-co/01` — whose make above it and generation
	 * below it are both published. Measured on the served HTML, it was linked from three
	 * directions at once: the make page's tiles, the generation's breadcrumb, and the
	 * inline copy of two published pages.
	 */
	const isLinkable = copyLinkable(view.tree, market);

	// Tiles for children a visitor can actually open. A tile onto a not-found body is a
	// worse experience than one fewer tile.
	const openChildren = (parent: CatalogNode) =>
		(view.tree.childrenOf.get(parent.vehicleId) ?? []).filter(
			// Not a page that redirects either: its tile would be a hop to somewhere the next tile
			// already points, and the page it names no longer renders.
			(child) =>
				(!child.page || isPubliclyVisible(child.page)) && !catalogRedirectTarget(market, child.urlPath),
		);
	const children = openChildren(node);

	// The generation whose sets this page lists: the page's own when it IS a generation, and the
	// model's only one when a model has just one. A model with a single generation used to show
	// that generation as one lonely tile and make the visitor click through to see any product; the
	// sets are the same ones the generation page lists, under the generation's name, so it is never
	// unclear which application the offer belongs to. With two or more generations nothing is shown
	// here — which of them is meant is the visitor's choice, not ours.
	const onlyGeneration =
		node.kind === "model"
			? children.filter(
					(child) =>
						child.kind === "generation" && (view.tree.applicationsOf.get(child.vehicleId)?.length ?? 0) > 0,
				)
			: [];
	const offersFor: CatalogNode | null =
		node.kind === "generation"
			? node
			: onlyGeneration.length === 1 && children.length === 1
				? onlyGeneration[0]!
				: null;

	// The same steps, words and addresses as the trail of a product made for this car
	// (`lib/product-trail.server.ts`): the shopper who opens a set finds the way back to this page in it.
	// An unpublished ancestor keeps its place in the trail and loses its link: dropping it would
	// misdescribe where this page sits.
	const crumbs: BreadcrumbItem[] = [
		// The market's canonical root, not the segment the artifact spells the page with: a page the
		// Czech catalogue publishes under the Slovak root (`/stresne-nosice/subaru/legacy-kombi/bh`)
		// sits in the Czech tree, whose root is `/cz/stresni-nosice`.
		{ label: t("nav.roofRacks"), href: marketHref(channel, categoryUrlFor(channel, slug)) },
		...vehicleTrailSteps(view.tree, node, {
			hrefOf: (step) => vehiclePageAddress(channel, step),
			linkable: (step) => vehiclePageLinkable(channel, step),
			years: (from, to) =>
				to === null ? t("fitment.yearFromOnly", { from }) : t("fitment.yearRange", { from, to }),
			linkLast: false,
		}),
	];

	// The generation picker of the pilot (`generation-picker-layout.ts`): a model with two or more generations
	// asks which one, and a generation says which other one its boundary year can also be.
	const pickerLayout = generationPickerLayout();
	const dataset = pickerLayout && node.kind !== "make" ? (await loadFitmentDataset()).dataset : null;
	const model = node.kind === "generation" ? view.tree.byVehicleId.get(node.parentId ?? "") : node;
	const choices =
		dataset && model
			? generationChoices(
					view.tree,
					model === node ? children : openChildren(model),
					dataset.generations,
					(child) => tileHref(channel, child),
				)
			: null;
	const pickerProps =
		pickerLayout && choices && choices.length > 1
			? {
					layout: pickerLayout,
					choices,
					model: nodeLabel(model!),
					// The clock is not read in the shell: the export's own year, and the next one, as the selector asks.
					lastYear: new Date(dataset!.generatedAt).getUTCFullYear() + 1,
				}
			: null;

	// A page with products takes the shop's own width from the crumbs down, so the heading, the
	// cards and the advice share one left edge; the prose keeps its reading measure inside it.
	const wide = Boolean(offersFor) || Boolean(pickerProps);
	const title = page.h1 ?? vehicleDisplayName(view.tree, node);
	const previewNotice = published ? null : (
		<p className="bg-status-warning-bg text-status-warning border-status-warning-border mt-4 rounded-md border px-3 py-2 text-sm">
			{t("catalog.previewNotice")}
		</p>
	);
	const lead = <ContentBlocks blocks={top} market={market} id="top" linkable={isLinkable} />;
	const plain = plainLead(top);

	return (
		<>
			{pickerProps ? (
				<>
					<Suspense fallback={null}>
						<VehicleSwitchTargets vehicleId={node.vehicleId} />
					</Suspense>
					<CategoryHero
						compact
						slim
						title={title}
						breadcrumbs={crumbs}
						description={plain}
						lead={plain ? null : lead}
						disclosure={{ more: t("common.showMore"), less: t("common.showLess") }}
						note={
							node.kind === "generation" ? (
								<NeighbourNote
									neighbours={neighboursOf(pickerProps.choices, node.vehicleId).map(({ choice, year }) => ({
										href: `${choice.href}?year=${year}`,
										text: t("fitment.generationPicker.neighbour", {
											year: String(year),
											generation: `${pickerProps.model} ${choice.name}`,
										}),
									}))}
								/>
							) : null
						}
					/>
					<div className="max-w-page mx-auto w-full px-4 sm:px-6 lg:px-8">
						{previewNotice}
						{node.kind === "model" ? (
							// The picker reads the year from the address, which the prerendered shell does not know: it
							// holds the same cards without one.
							<Suspense fallback={<GenerationPickerView {...pickerProps} />}>
								<GenerationPicker {...pickerProps} />
							</Suspense>
						) : null}
					</div>
				</>
			) : (
				<div className={cn("mx-auto w-full px-4 pt-8 sm:px-6 lg:px-8", wide ? "max-w-page" : "max-w-5xl")}>
					{/* Own boundary: other markets' artifacts must never hold up this page. */}
					<Suspense fallback={null}>
						<VehicleSwitchTargets vehicleId={node.vehicleId} />
					</Suspense>
					<Breadcrumbs items={crumbs} />

					{previewNotice}

					<h1 className="text-text-primary mt-4 text-2xl font-bold break-words sm:text-3xl">{title}</h1>

					{/* Above the listing: the short lead. */}
					<div className={cn("mt-4", wide && "max-w-3xl")}>{lead}</div>

					<ChildTiles channel={channel} nodes={children} />
				</div>
			)}

			{/* Products only where the page names ONE generation: the first level at which the fitment
		    data makes a claim about a specific car. A make page, and a model with several
		    generations, are still browsing — the tiles above are the way on.

		    The listing is as wide as the shop's own listings (`max-w-page`), not as the article column
		    above and below it: four cards to a row where the screen has the room. */}
			{offersFor ? (
				<div className="max-w-page mx-auto w-full px-4 sm:px-6 lg:px-8">
					<Suspense fallback={<OfferSkeleton title={t("configurator.resultsTitle")} />}>
						<Offers
							vehicleId={offersFor.vehicleId}
							channel={channel}
							locale={locale}
							// The page's own address, not the generation's: a model with one generation lists
							// that generation's sets under the model's address, and the links stay on it.
							path={tileHref(channel, node)}
							search={searchParams}
						/>
					</Suspense>
				</div>
			) : null}

			<div className={cn("mx-auto w-full px-4 pb-8 sm:px-6 lg:px-8", wide ? "max-w-page" : "max-w-5xl")}>
				{/* Below the listing: the advice. Server-rendered, no interaction required. */}
				{body.length > 0 ? (
					<section className="border-border-default mt-10 border-t pt-8">
						<div className={cn(wide && "max-w-3xl")}>
							<ContentBlocks blocks={body} market={market} id="body" linkable={isLinkable} />
						</div>
					</section>
				) : null}
			</div>
		</>
	);
}
