import { Suspense } from "react";
import { type Metadata } from "next";
import { connection } from "next/server";
import { buildAlternatesMetadata } from "@/lib/seo/hreflang";
import { marketOpenGraph } from "@/lib/seo/metadata";
import { formatPageTitle } from "@/config/brand";
import { categoriesFor } from "@/config/categories";
import { getMarketAssortment, offersCategory, offersFullRange } from "@/lib/market-assortment";
import { transformToProductCard } from "@/ui/components/plp/utils";
import { FeaturedShowcase } from "@/ui/components/homepage/featured-showcase";
import { FEATURED_ROW } from "@/ui/components/homepage/featured-row";
import {
	HeroSection,
	HeroProductCard,
	HeroVehiclePanel,
	HeroVehiclePanelSkeleton,
	CategoryGrid,
	CategoryGridPhotos,
	WinterChainsBand,
	BrandsStrip,
	AdviceAndNewsletter,
	HomepageStructuredData,
} from "@/ui/components/homepage";
import Link from "next/link";
import { HomeHeading } from "@/ui/components/homepage/home-heading";
import { HeroBenefits } from "@/ui/components/homepage/hero-benefits";
import { ArrowRightIcon } from "lucide-react";
import { marketHref } from "@/lib/channel-map";
import { getSceneryOrNone, heroImage, heroWithPhoto } from "@/lib/homepage/scenery";
import { getHeroShowcaseOrNone } from "@/lib/homepage/showcase";
import { heroSceneFor } from "@/lib/homepage/hero-choice";
import { chainSeasonNow } from "@/lib/homepage/season";
import { HERO_SCENERY } from "@/config/storefront-imagery";
import { TYRE_SHELF_SLUG } from "@/config/tyre-shelves";
import { getTranslations } from "next-intl/server";
import { getLocaleFromChannel } from "@/config/locale";
import { FEATURED_PRODUCTS_LIMIT, featuredShelfSlugs, getFeaturedSelection } from "@/lib/homepage/featured";
import { groupByCategory, interleave, type FeaturedTab } from "@/lib/homepage/featured-groups";
import { type ProductCardData } from "@/ui/components/plp/product-card";
import { cn } from "@/lib/utils";

export async function generateMetadata(props: { params: Promise<{ channel: string }> }): Promise<Metadata> {
	const { channel } = await props.params;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "home" });

	// `absolute`, because the (main) layout pins the bare site name as the title of
	// every page that does not set its own. That is right for the rest of the site
	// and wrong here: the homepage is the one page whose title has to say what the
	// shop sells, and "MAKY.STORE" says nothing. It mirrors the H1 on purpose.
	//
	// og:title and twitter:title are NOT set here — Next fills them from the
	// resolved title and description, which is how the current (wrong) values got
	// there in the first place.
	//
	// Homepage owns the market canonical (/{market}) + hreflang alternates, and og:url is
	// that canonical.
	const { alternates } = buildAlternatesMetadata(channel);
	// A market that sells only the roof-rack sets gets a title and a description that say so,
	// not the full Slovak range (`lib/market-assortment.ts`).
	const full = offersFullRange(await getMarketAssortment(channel));
	return {
		title: { absolute: formatPageTitle(t(full ? "heroTitle" : "heroTitleRoofRacks")) },
		description: t(full ? "metaDescription" : "metaDescriptionRoofRacks"),
		alternates,
		openGraph: marketOpenGraph(channel, alternates.canonical),
	};
}

/** The owner's hero from Payload: a photograph across the hero, with the approved late-light grade. */
const OWNERS_HERO_LOOK = { kind: "scene", warm: true } as const;

export default async function Page(props: { params: Promise<{ channel: string }> }) {
	const { channel } = await props.params;
	// Scenery is cached for hours and never throws here; without it the hero is its dark ground.
	// The assortment is cached too, and never throws: what this market sells decides the tiles,
	// the hero's photo, its H1 and its lead — read once here, so the tiles' fallback and the
	// tiles themselves agree and nothing moves when the photos land. The season is a cached
	// answer as well (the static shell may not read the clock itself).
	const [scenery, assortment, chainSeason] = await Promise.all([
		getSceneryOrNone(channel),
		getMarketAssortment(channel),
		chainSeasonNow(),
	]);
	const offered = categoriesFor("home")
		.filter((category) => offersCategory(assortment, category.slug))
		.map((category) => category.slug);

	// The hero shows something this market sells (`heroSceneFor`); the owner's photo from Payload,
	// where he published one for the market, wins over it.
	const heroKey = heroWithPhoto(
		scenery,
		heroSceneFor((slug) => offersCategory(assortment, slug), chainSeason),
	);
	const hero = heroKey ? HERO_SCENERY[heroKey] : null;
	const heroPhoto = heroImage(scenery, heroKey);
	const ownersHero = heroPhoto?.source === "cms";
	// Start this short-deadline read ahead of the optional shelves and brand strip.
	// Only a scene with a photo renders a card, including a market's own CMS scene.
	const showcase =
		heroPhoto && hero?.kind === "scene" ? getHeroShowcaseOrNone(channel, hero.photo.productId) : null;

	return (
		<>
			{/* OnlineStore + WebSite — who sells here, the return window, delivery times.
			    The homepage is the one page that describes the shop in full; product pages
			    point at it by `@id`. */}
			<Suspense fallback={null}>
				<HomepageStructuredData params={props.params} />
			</Suspense>

			{/* The photo, the words and the panel's frame are in the static shell. The vehicle panel is
			    request-time (it reads the car in use) and the floating product card is this market's
			    product; each has its own boundary, so nothing moves when they land. */}
			<HeroSection
				channel={channel}
				assortment={assortment}
				hasCategories={offered.length > 1}
				photo={heroPhoto}
				photoName={ownersHero ? "cms" : heroPhoto ? heroKey : null}
				look={ownersHero || !hero ? OWNERS_HERO_LOOK : hero}
				vehicle={
					<Suspense fallback={<HeroVehiclePanelSkeleton />}>
						<HeroVehiclePanel params={props.params} />
					</Suspense>
				}
				// Not in a Suspense boundary of its own: its data is cached, so it resolves in the
				// static shell, and a completed boundary this far down the page would be outlined
				// behind the footer (the flush is past React's 12 800-byte chunk by now).
				productCard={
					showcase && (
						<HeroProductCard
							channel={channel}
							showcase={showcase}
							// "Na fotke" only when the photo is the product's own; over the owner's
							// illustration from Payload the card recommends instead.
							showsProduct={!ownersHero && !!hero?.showsProduct}
						/>
					)
				}
			/>

			<Suspense fallback={<CategoryGrid photos={null} offered={offered} />}>
				<CategoryGridPhotos channel={channel} offered={offered} tiles={scenery?.tiles} />
			</Suspense>

			{/* Snow chains by rim, in the season and where they are sold. Cached reads only, inline
			    for the reason the product card gives. */}
			<WinterChainsBand
				channel={channel}
				inSeason={chainSeason}
				offered={offersCategory(assortment, TYRE_SHELF_SLUG)}
				photo={scenery?.winterBand ?? null}
			/>

			<BrandsStrip channel={channel} />
			<HeroBenefits channel={channel} variant="hero" />

			{/* Featured Products — the owner's collection, or this market's own shelves where it holds
			    nothing the market sells (`lib/homepage/featured.ts`). With neither, no section at all.

			    The shelves are read at request time, never into the page's shell. A market the build did not
			    prerender, a page whose copy ran out (nobody opened it for an hour, five minutes after its brand
			    list was refreshed) and a page a catalogue event has just expired are all rendered while the
			    visitor waits, and Next sends nothing until the shell is complete: with the shelves in it (up to
			    six queries, one after another) the visitor looked at a blank tab for as long as they took. Read
			    here, they arrive behind the skeleton of a page that already works.
			    A market without shelves has one cached read and usually no section, so it stays in the shell:
			    a skeleton that turns into nothing would move the page. */}
			{featuredShelfSlugs(offered).length > 0 ? (
				<Suspense fallback={<FeaturedProductsSkeleton />}>
					<StreamedFeaturedProducts channel={channel} offered={offered} />
				</Suspense>
			) : (
				<FeaturedProducts channel={channel} offered={offered} />
			)}

			{/* Inline, like the product card above: cached reads only, and an empty-fallback
			    boundary here would be outlined after the footer and push it down on arrival. */}
			<AdviceAndNewsletter channel={channel} photo={scenery?.advice ?? null} />
		</>
	);
}

type FeaturedProductsProps = { channel: string; offered: readonly string[] };

/** The same section, kept out of the shell (see where it is rendered). What it reads stays cached. */
async function StreamedFeaturedProducts(props: FeaturedProductsProps) {
	await connection();
	return <FeaturedProducts {...props} />;
}

async function FeaturedProducts({ channel, offered }: FeaturedProductsProps) {
	const selection = await getFeaturedSelection(channel, offered);

	// Nothing to recommend here → hide the whole section (no heading, no English placeholder).
	if (!selection) return null;

	const locale = getLocaleFromChannel(channel);
	const [t, tNav] = await Promise.all([
		getTranslations({ locale, namespace: "home" }),
		getTranslations({ locale, namespace: "nav" }),
	]);
	const card = (product: Parameters<typeof transformToProductCard>[0]) => {
		// This row has no filter, sort or list-impression events. Keep those fields off
		// the wire. Add-to-cart measurement uses the result of the action itself.
		const {
			analytics: _analytics,
			colors: _colors,
			sizes: _sizes,
			createdAt: _createdAt,
			...display
		} = transformToProductCard(product, channel, locale);
		return display;
	};

	// The same card as a category page — one product card across the shop — in the homepage's
	// five-column rows. The owner's collection keeps his order and gets a tab per category among
	// its products; the shelves get a tab each, named as in the menu, and "all" takes turns
	// between them.
	let all: ProductCardData[];
	let tabs: FeaturedTab<ProductCardData>[];
	if (selection.source === "collection") {
		all = selection.products.map(card);
		tabs = groupByCategory(all);
	} else {
		const keys = new Map(categoriesFor("home").map((category) => [category.slug, category.key]));
		tabs = selection.shelves.map((shelf) => ({
			id: shelf.slug,
			name: tNav(keys.get(shelf.slug) ?? shelf.slug),
			products: shelf.products.map(card),
		}));
		all = interleave(
			tabs.map((tab) => tab.products),
			FEATURED_PRODUCTS_LIMIT,
		);
	}

	return (
		<section className="max-w-page mx-auto px-4 pt-10 pb-6 sm:px-6 sm:pt-14 lg:px-8">
			<div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
				<HomeHeading>{t("featuredTitle")}</HomeHeading>
				<Link
					href={marketHref(channel, "/products")}
					className="text-text-primary hover:text-brand group inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold transition-colors"
				>
					{t("featuredAll")}
					<ArrowRightIcon
						className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
						strokeWidth={2.25}
						aria-hidden="true"
					/>
				</Link>
			</div>
			<FeaturedShowcase all={all} tabs={tabs} allLabel={t("featuredTabAll")} tabsLabel={t("featuredTitle")} />
		</section>
	);
}

/**
 * The featured section while it streams: the same heading and tab slots and the same row of cards as tall
 * as the shop's (a square photo and some 340 px of title, facts, price and purchase row, measured on the
 * live homepage 2026-12-21 at 390, 768 and 1440 px), so what follows the section hardly moves when the
 * products land. `surface-muted`, because `surface-secondary` is the page's own ground.
 */
function FeaturedProductsSkeleton() {
	return (
		<section className="max-w-page mx-auto px-4 pt-10 pb-6 sm:px-6 sm:pt-14 lg:px-8" aria-hidden="true">
			<div className="bg-surface-muted h-8 w-64 max-w-full rounded-xs motion-safe:animate-pulse sm:h-11" />
			{/* "All products" stands beside the heading on a wide screen and under it on a phone. */}
			<div className="bg-surface-muted mt-2 h-5 w-32 rounded-xs motion-safe:animate-pulse sm:hidden" />
			<div className="bg-surface-muted mt-5 mb-1 h-10 w-full max-w-xl rounded-xs motion-safe:animate-pulse" />
			<div className={cn("mt-6", FEATURED_ROW)}>
				{Array.from({ length: FEATURED_PRODUCTS_LIMIT }).map((_, i) => (
					<div key={i} className="border-border-default bg-surface-card flex flex-col rounded-sm border">
						<div className="bg-surface-muted aspect-square rounded-t-sm motion-safe:animate-pulse" />
						<div className="flex h-[21.25rem] flex-col gap-3 px-4 py-4">
							<div className="bg-surface-muted h-3 w-24 rounded-xs" />
							<div className="bg-surface-muted h-[3lh] w-full rounded-xs" />
							<div className="bg-surface-muted h-3 w-4/5 rounded-xs" />
							<div className="bg-surface-muted h-3 w-3/5 rounded-xs" />
							<div className="bg-surface-muted mt-auto h-8 w-28 rounded-xs" />
							<div className="bg-surface-muted h-11 w-full rounded-xs" />
						</div>
					</div>
				))}
			</div>
		</section>
	);
}
