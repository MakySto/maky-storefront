"use client";
import { beginCatalogueNavigation } from "@/ui/components/shared/catalogue-fallback";

import Link, { useLinkStatus } from "next/link";
import { ArrowRightIcon, CarFrontIcon } from "lucide-react";
import type { EcommerceItem } from "@/lib/analytics/ecommerce";
import { useTranslations } from "next-intl";

import { Badge } from "@/ui/components/ui/badge";
import { QuantityStepper } from "@/ui/components/ui/quantity-stepper";
import {
	ACTION_ROW,
	CARD,
	DETAIL_LINK,
	FACTS_COLUMN,
	MEDIA_BOX,
	MEDIA_COLUMN,
	PRICE_ROW,
	SPECS_BLOCK,
	TITLE,
} from "@/ui/components/listing/card-layout";
import { catalogueTitle } from "@/lib/listing/catalogue-title";
import { cardKicker, setKicker } from "@/ui/components/listing/kicker";
import { ListingMedia } from "@/ui/components/listing/listing-media";
import { ListingSpecs, withComposedLabels, type ListingSpec } from "@/ui/components/listing/listing-specs";
import { AvailabilityBadge } from "@/ui/components/product/availability-badge";
import { StarRating } from "@/ui/components/product/star-rating";
import { WishlistButton } from "@/ui/components/wishlist/wishlist-button";
import { cn } from "@/lib/utils";
import { quoteInsteadOfPrice } from "@/config/quote-only";
import { isPlaceholderProductImage } from "@/lib/product-image";
import type { SetTitle } from "@/lib/fitment/set-title";
import { isTyreSizeCode } from "@/lib/tyre-size/codes";
import { TYRE_FIELDS } from "@/lib/tyre-size/fields";
import type { TyreCardFit } from "@/lib/tyre-size/types";
import { useLocale } from "@/providers/locale-provider";
import { withUnits } from "@/lib/text/with-units";
import { KeepTogether } from "@/ui/components/ui/keep-together";
import { addListingItemToCartAction } from "./actions";
import { CartForm } from "./cart-form";
import { AddButton } from "./listing-add-to-cart";
import { TyreFitLine } from "./tyre-fit-line";

export interface ProductCardData {
	id: string;
	/** The card's item in the list events of the measurement (`transformToProductCard`); absent, the card is not measured. */
	analytics?: EcommerceItem | null;
	name: string;
	slug: string;
	/** Manufacturer (Thule, Menabo…), not the category. */
	brand?: string | null;
	/** One-line distinguishing fact — volume, capacity, load. */
	note?: string | null;
	/**
	 * What a vehicle-specific set is FOR, from the source's own application — the roof it needs and
	 * the model years it is made for, already in the reader's words. Absent for every product the
	 * compatibility programme has no row for. It is a statement about the SET, never about the
	 * shopper's car: it appears with or without a car chosen, and does not say "fits".
	 */
	fit?: { roof: string | null; years: string } | null;
	/**
	 * The set's name taken apart into the product and the car, when it can be. With it the card says
	 * the car and the years once, under a short name, instead of printing them in a long name and
	 * again beneath it. Absent, the name is printed whole.
	 */
	setTitle?: SetTitle | null;
	/**
	 * The version of a van the set is made for, in the source's own words ("Určené len pre verziu: dĺžka L4,
	 * vysoká strecha."). Present only where every application of the set says the same, so a set made for
	 * several versions says nothing and its page does.
	 */
	versionNote?: string | null;
	/**
	 * What the card says about the shopper's tyre size, for a snow chain or sock when the shopper has given one
	 * (`lib/tyre-size/card-fit`). Absent for every other product, and for every product while no size is known.
	 */
	tyreFit?: TyreCardFit | null;
	productCode?: string | null;
	/** Set only when the product has exactly one variant. */
	variantId?: string | null;
	quantityAvailable?: number | null;
	trackInventory?: boolean | null;
	availabilityMode?: string | null;
	/** Saleor Product.rating — null across the catalogue today. */
	rating?: number | null;
	price: number;
	compareAtPrice?: number | null;
	currency: string;
	image: string;
	imageAlt?: string;
	/**
	 * The product's own SECOND photograph, shown over the first while the card is hovered or has
	 * focus. Absent when the gallery holds one image, and then the card does not swap.
	 */
	hoverImage?: string | null;
	/**
	 * The three or four parameters that tell this product from its neighbours, already worded in the
	 * reader's language — from CFM's facets for a vehicle set, from the product's attributes for
	 * everything else. Only what the data carries: an absent parameter is absent, never a dash.
	 */
	specs?: ListingSpec[];
	/** What a complete set contains ("priečniky, pätky, montážny kit"), when CFM says. */
	includes?: string | null;
	href: string;
	/** Saleor channel slug — the add-to-cart action needs it in the form. */
	channel: string;
	/** Channel-level purchase switch; false is still a visible catalogue card. */
	isPurchasable: boolean;
	badge?: "sale" | "new" | null;
	colors?: { name: string; hex: string }[];
	sizes?: string[];
	/** `baseSlug` is the category's Saleor slug, which `slug` is only on the Slovak shop: abroad it is the translated one. */
	category?: { id: string; name: string; slug: string; baseSlug?: string } | null;
	createdAt?: string | null;
	hasVariants?: boolean;
}

/**
 * How the card offers the purchase.
 *
 * - `stepper` — quantity and "Do košíka" side by side: the homepage's rows of five.
 * - `button` — one full-width "Do košíka": the category grid beside its filter panel, as the
 *   approved category page draws it. The quantity is then 1, and the cart changes it.
 *
 * A phone shows one card to a row (see ProductGrid), so the stepper has room there too.
 */
export type ProductCardPurchase = "stepper" | "button";

interface ProductCardProps {
	product: ProductCardData;
	/** Preloads the image. Reserve for the single LCP candidate — see ProductGrid. */
	priority?: boolean;
	purchase?: ProductCardPurchase;
}

// "Thule Epos 2" and "Snehové reťaze DAC Blue ICE" both have a useful heading
// above the model. Only lift exact catalogue fields on whole-word boundaries:
// never split "Pro-USER" after "Pro" or move a maker out of a sentence.
function makerPrefix(lead: string, product: ProductCardData) {
	const maker = product.brand?.trim();
	if (!maker) return "";
	const category = product.category?.name.trim();
	for (const part of category ? [maker, `${category} ${maker}`] : [maker]) {
		const prefix = lead.slice(0, part.length);
		if (prefix.toLowerCase() === part.toLowerCase() && /^\s+[\p{L}\p{N}]/u.test(lead.slice(part.length))) {
			return prefix;
		}
	}
	return "";
}

const OVERLINE =
	"text-brand mb-1.5 flex items-center gap-2 text-xs leading-snug font-bold tracking-[0.1em] wrap-anywhere uppercase before:bg-brand before:h-px before:w-5 before:shrink-0";

/** Show feedback on the activated link while the category is still visible. */
function ProductLinkProgress() {
	const { pending } = useLinkStatus();
	return pending ? (
		<span
			aria-hidden="true"
			className="bg-brand pointer-events-none absolute inset-x-0 top-0 z-10 h-1 motion-safe:animate-pulse"
		/>
	) : null;
}

/**
 * Listing card — the one card for category pages, search, collections, favourites and the
 * homepage.
 *
 * Third pass (owner, 2026-09-24/25): ONE card to a row on a phone, the photo on top and the full
 * width of the card; the product facts in the middle; a hairline, then the price, the lead time
 * and the purchase. The hierarchy:
 *
 *   photo + heart
 *   BRAND · category
 *   name · one distinguishing fact · SKU · stars
 *   ─────────────────────
 *   price  ● availability
 *   quantity + add
 *
 * - The photo is the product from Saleor, WHOLE (`object-contain` on the card's own white), in a
 *   square window that is the card's whole width (owner, 2026-11-07: the previews are to take
 *   almost the whole width of every card, not a small picture in a wide, low window).
 * - Listing cards use the maker over the model and the product type below it.
 *   A catalogue description takes the type's place. The homepage retains its single line.
 * - Long names and vehicle details wrap so the shopper can check the version and roof type.
 * - The heart keeps the product in this browser's favourites (`lib/wishlist`) — a real list, on
 *   `/{market}/oblubene`, not a decoration.
 * - Stars only when Saleor carries a rating (`StarRating` renders nothing for null — the whole
 *   catalogue today). No badge the data does not back.
 * - The facts block grows (`flex-1`), so the hairline, the prices and the buttons of a row of
 *   cards line up whatever their names. The availability never breaks inside its words: when it
 *   does not fit beside the price it takes the next line whole.
 * - An add does not add a line to the card: the button says "Pridané" for a moment (and the
 *   form's hidden status line says it to a screen reader). A line under one card's button used
 *   to push that card's purchase row out of line with its neighbours.
 */
export function ProductCard({ product, priority = false, purchase = "stepper" }: ProductCardProps) {
	const tCommon = useTranslations("common");
	const tProduct = useTranslations("product");
	const tCart = useTranslations("cart");
	const tFit = useTranslations("fitment");
	const tListing = useTranslations("listing");
	const tTyre = useTranslations("tyreSize");
	const { locale } = useLocale();

	const listing = purchase === "button";
	const money = new Intl.NumberFormat(locale, { style: "currency", currency: product.currency });
	// A promotion can apply to one variant without reducing the lowest price.
	const comparison =
		product.compareAtPrice && (!listing || product.compareAtPrice > product.price)
			? product.compareAtPrice
			: null;

	const badgeLabel =
		product.badge === "sale" ? tCommon("sale") : product.badge === "new" ? tCommon("new") : null;

	// A product this market does not sell, in a category that asks for a quote instead of a price
	// (`config/quote-only.ts`): the card says so where the price would be.
	const quoteOnly = quoteInsteadOfPrice({
		isPurchasable: product.isPurchasable,
		categorySlug: product.category?.baseSlug ?? product.category?.slug,
	});

	// Only offer a direct add when there is nothing left to choose. A snow chain or sock is added WITH a tyre size
	// (`lib/tyre-size`): its card adds in one click when the card already holds a size that fits it (`tyreFit`,
	// green: the size the shopper gave and the product's list holds), exactly like a roof-rack card with the car
	// chosen. With no size, a size that does not fit or a question still to be answered it links to the page, where
	// that is settled. The server checks the pair again whatever the form says (`resolveTyreSelection`).
	const tyreFits = product.tyreFit?.kind === "fits" ? product.tyreFit : null;
	const canAddDirectly =
		product.isPurchasable &&
		Boolean(product.variantId) &&
		product.quantityAvailable !== 0 &&
		(!isTyreSizeCode(product.productCode) || tyreFits !== null);

	// A product mid-import has no thumbnail yet. Show a quiet placeholder rather
	// than the broken-image glyph, which reads as a fault in the shop. Same for the grey
	// "no image" GIF some products were imported with — `transformToProductCard` already
	// drops it; this is the backstop for any other producer of card data.
	const hasImage =
		Boolean(product.image) &&
		product.image !== "/placeholder.svg" &&
		!isPlaceholderProductImage(product.image);

	const isSet = Boolean(product.fit);
	const shownName = product.fit && product.setTitle ? product.setTitle.model : product.name;
	// A set taken apart is short and its name carries the maker. The homepage retains
	// its phone-only line, while a listing gives a leading maker its own line at all widths.
	const takenApart = Boolean(product.fit && product.setTitle);
	// A set's model and vehicle already have their own layout. A catalogue title with
	// a description supplies the context otherwise given by the shelf above the name.
	const { lead, detail } = isSet ? { lead: shownName, detail: null } : catalogueTitle(shownName);
	const prefix = listing ? makerPrefix(lead, product) : "";
	const model = listing ? withUnits(lead.slice(prefix.length).trimStart()) : lead;
	const kicker =
		takenApart && !listing
			? setKicker(product.brand, product.category?.name)
			: cardKicker(shownName, product.brand, detail ? null : product.category?.name);
	const overline = prefix ? null : kicker.brand ?? kicker.category;
	const typeBelow = prefix || kicker.brand ? kicker.category : null;
	// Some catalogue names already contain the public code, often as the entire
	// suffix after an en dash. Keep it in the link and skip a repeated SKU row.
	const code = !isSet && !product.productCode?.includes("|") ? product.productCode : null;
	const codeAsDetail = listing && code && code === detail;
	const codeInTitle = codeAsDetail || (listing && code && shownName.split(/\s+/).includes(code));
	// A combined size ("190 × 80 × 40 cm") and a kit's bars ("4 × 180 cm") have no attribute to take their name from.
	const specs = withComposedLabels(product.specs ?? [], {
		dimensions: tListing("specDimensions"),
		bars: tListing("specBars"),
	});

	return (
		<article
			// Where a click on the card is told to the list measurement (`ItemListMeasurement`).
			data-product-id={product.id}
			className={cn(
				CARD,
				// Tracks are shared within a grid row. Specs, prices and controls align
				// even when the titles or availability messages wrap differently.
				listing &&
					"rounded-lg sm:row-span-5 sm:grid sm:grid-rows-subgrid sm:gap-y-0 group-data-[view=list]/lv:sm:row-span-1",
				// The title's link is the card's link (its span covers the card), and its own outline
				// would draw around the title alone: the keyboard focus rings the whole card instead.
				"has-[h2_a:focus-visible]:ring-ring has-[h2_a:focus-visible]:ring-2 has-[h2_a:focus-visible]:ring-offset-2",
			)}
		>
			<div data-card-media="" className={MEDIA_COLUMN}>
				{/* The product whole, never cropped: wide boxes and bars fill the window, a tall carrier
				    stands in it. The window is a fixed ratio so nothing jumps while photographs load; in
				    a list it is the card's full height. */}
				<Link
					href={product.href}
					onNavigate={() => beginCatalogueNavigation("product")}
					tabIndex={-1}
					aria-hidden="true"
					className={cn(MEDIA_BOX, listing && "bg-none")}
				>
					<ProductLinkProgress />
					<ListingMedia
						className={cn("p-3 motion-reduce:transition-none", listing ? "rounded-lg" : "mix-blend-multiply")}
						src={hasImage ? product.image : null}
						alt={product.imageAlt || product.name}
						hoverSrc={product.hoverImage}
						sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, (max-width: 1439px) 25vw, 20vw"
						priority={priority}
						emptyLabel={tProduct("noImageAvailable")}
					/>
				</Link>
				{badgeLabel && (
					<Badge
						variant={product.badge === "sale" ? "destructive" : "default"}
						className={cn(
							"absolute top-3 left-3",
							listing && "rounded-sm py-1 font-bold",
							listing &&
								(product.badge === "sale" ? "bg-promo-solid text-on-promo" : "bg-surface-accent text-brand"),
						)}
					>
						{badgeLabel}
					</Badge>
				)}
				{/* Above the card-wide link (`z-10`), so it saves instead of opening the product. */}
				<WishlistButton
					productId={product.id}
					productName={product.name}
					className="border-border-subtle bg-surface-card/95 hover:border-brand/50 absolute top-2.5 right-2.5 z-10 size-11 border shadow-sm"
				/>
			</div>

			{/* The facts and the full title share one grid track across each row. */}
			<div data-card-facts="" className={cn(FACTS_COLUMN, listing && "pt-2")}>
				{/* The maker and the shelf, only what the name does not already say. */}
				{listing
					? overline && (
							<p className={cn(OVERLINE, !kicker.brand && "font-semibold tracking-normal normal-case")}>
								{overline}
							</p>
						)
					: (kicker.brand || kicker.category) && (
							<p
								className={cn(
									"text-text-secondary line-clamp-1 text-xs leading-snug",
									takenApart && "sm:hidden",
								)}
							>
								{kicker.brand && (
									<span className="text-brand font-bold tracking-[0.1em] uppercase">{kicker.brand}</span>
								)}
								{kicker.brand && kicker.category && <span aria-hidden="true"> · </span>}
								{kicker.category && <span>{kicker.category}</span>}
							</p>
						)}
				{/* The heading carries the whole accessible product name. */}
				<h2 className={cn(TITLE, takenApart && "sm:mt-0", (listing || !overline) && "mt-0")}>
					<Link
						href={product.href}
						onNavigate={() => beginCatalogueNavigation("product")}
						className="text-text-primary group-hover/card:text-brand transition-colors focus-visible:outline-hidden"
					>
						<ProductLinkProgress />
						{/* The whole card is the link's target area; the title carries its name. */}
						<span className="absolute inset-0" aria-hidden="true" />
						{prefix && <span className={OVERLINE}>{prefix} </span>}
						<span
							className={
								detail || prefix
									? "block text-xl leading-tight font-extrabold tracking-[-0.025em] sm:text-[1.125rem]"
									: undefined
							}
						>
							<KeepTogether text={model} />
						</span>
						{detail && (
							<>
								<span className="sr-only"> – </span>
								<span
									className={cn(
										"mt-1.5 block leading-snug font-normal tracking-normal",
										codeAsDetail
											? "text-text-tertiary text-xs tabular-nums"
											: "text-text-secondary text-[0.9375rem] first-letter:uppercase sm:text-sm",
									)}
								>
									{codeAsDetail && <span aria-hidden>{tProduct("sku")}: </span>}
									<KeepTogether text={withUnits(detail)} />
								</span>
							</>
						)}
					</Link>
				</h2>
				{listing && typeBelow && (
					<p className="text-text-secondary mt-1.5 text-sm leading-snug break-words">{typeBelow}</p>
				)}
				{/* What the set is for. Taken apart: the car and the years on one line, the roof under
				    it. Whole: the roof and the years in the words the title buries at its end. */}
				{product.fit && product.setTitle && (
					<>
						<p
							className={cn(
								"text-text-secondary mt-1 text-[0.8125rem] leading-snug",
								listing ? "mt-2 text-sm font-medium break-words" : "line-clamp-2",
							)}
							data-testid="card-vehicle"
						>
							{listing && <CarFrontIcon aria-hidden className="text-brand mr-1.5 inline size-4" />}
							<KeepTogether text={product.setTitle.vehicle} />
							<span aria-hidden="true"> · </span>
							{product.fit.years}
						</p>
						{product.fit.roof && (
							<p
								className={cn(
									"text-text-primary mt-0.5 text-[0.8125rem] leading-snug font-medium",
									listing ? "break-words" : "line-clamp-2",
								)}
								data-testid="card-roof"
							>
								{product.fit.roof}
							</p>
						)}
					</>
				)}
				{product.versionNote && (
					<p
						className={cn(
							"text-text-primary mt-0.5 text-[0.8125rem] leading-snug font-medium",
							listing ? "break-words" : "line-clamp-2",
						)}
						data-testid="card-version"
					>
						{product.versionNote}
					</p>
				)}
				{product.fit && !product.setTitle && (
					<p
						className={cn(
							"text-text-secondary mt-1 text-[0.8125rem] leading-snug",
							listing ? "break-words" : "line-clamp-2",
						)}
						data-testid="card-fit"
					>
						{product.fit.roof && (
							<>
								<span>{tFit("cardRoof", { roof: product.fit.roof })}</span>
								<span aria-hidden="true"> · </span>
							</>
						)}
						<span>{tFit("cardYears", { years: product.fit.years })}</span>
					</p>
				)}
				{product.tyreFit && (
					<TyreFitLine
						fit={product.tyreFit}
						className={cn("mt-2", listing && "max-w-full self-start rounded-sm px-2.5 py-1.5 break-words")}
					/>
				)}
			</div>

			<div className={SPECS_BLOCK}>
				{specs.length > 0 ? (
					<ListingSpecs
						specs={specs}
						className={
							listing
								? "bg-surface-secondary -mx-1.5 rounded-sm px-2.5 py-2.5 tabular-nums [&_dd]:font-bold"
								: "border-border-subtle border-t pt-3"
						}
					/>
				) : (
					product.note && (
						<p
							className={cn("text-text-secondary text-[0.8125rem]", listing ? "break-words" : "line-clamp-1")}
						>
							{product.note}
						</p>
					)
				)}
				{product.includes && (
					<p
						className={cn(
							"text-text-secondary mt-2 text-[0.8125rem] leading-snug",
							listing ? "break-words" : "line-clamp-2",
						)}
					>
						{product.includes}
					</p>
				)}
				{/* The code is for finding the product again, not for choosing it: a quiet line, and not at
				    all for a set, whose code is several components' codes joined with a bar. */}
				{code && !codeInTitle && (
					<p className="text-text-tertiary mt-2 text-xs break-words">
						{tProduct("sku")}: <span className="tabular-nums">{code}</span>
					</p>
				)}

				{/* Renders nothing until something actually populates Product.rating */}
				<StarRating rating={product.rating} className="mt-1.5" />
			</div>

			{/* A hairline inset to the text, then the price and what the catalogue says about
			    availability. Not positioned: a click here still reaches the card-wide link. */}
			<div className={cn(PRICE_ROW, "@container/price")}>
				{quoteOnly ? (
					<span className="text-text-primary text-base leading-tight font-semibold">
						{tProduct("requestQuote")}
					</span>
				) : (
					<span className="flex min-w-0 flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere] @max-[14.75rem]/price:basis-full">
						<span
							className={cn(
								"text-price-current text-2xl leading-tight font-extrabold tracking-[-0.035em] tabular-nums sm:text-[1.375rem]",
								listing && "sm:text-2xl",
								comparison !== null && "text-price-sale",
							)}
						>
							{money.format(product.price)}
						</span>
						{comparison !== null && (
							<span
								className={cn(
									"text-sm tabular-nums line-through",
									listing ? "text-text-tertiary" : "text-price-compare",
								)}
							>
								{money.format(comparison)}
							</span>
						)}
					</span>
				)}
				{product.isPurchasable ? (
					<AvailabilityBadge
						label={tCommon}
						short
						mode={product.availabilityMode}
						trackInventory={product.trackInventory}
						quantityAvailable={product.quantityAvailable}
						className="text-[0.8125rem] leading-snug font-semibold"
					/>
				) : quoteOnly ? null : (
					<span className="text-text-secondary text-xs">{tCart("addUnavailable")}</span>
				)}
			</div>

			{/* The purchase row, pinned to the foot of the card. Above the card-wide link
			    (`relative`), so the stepper and the button stay clickable. */}
			<div data-card-actions="" className={ACTION_ROW}>
				{canAddDirectly ? (
					<CartForm action={addListingItemToCartAction} quietSuccess>
						<div className="flex items-stretch gap-2">
							<input type="hidden" name="channel" value={product.channel} />
							<input type="hidden" name="variantId" value={product.variantId ?? ""} />
							<input type="hidden" name="maxQuantity" value={product.quantityAvailable ?? ""} />
							{tyreFits && (
								<>
									<input type="hidden" name={TYRE_FIELDS.mode} value="size" />
									<input type="hidden" name={TYRE_FIELDS.size} value={tyreFits.size} />
									<input type="hidden" name={TYRE_FIELDS.answer} value={tyreFits.answer ?? ""} />
								</>
							)}
							{purchase === "stepper" ? (
								<QuantityStepper name="quantity" max={product.quantityAvailable ?? undefined} compact />
							) : (
								<input type="hidden" name="quantity" value="1" />
							)}
							<AddButton withIcon={purchase === "button"} />
						</div>
					</CartForm>
				) : (
					// Button is a plain <button> in this codebase — no asChild slot — so
					// the link carries the styling itself.
					<Link
						href={product.href}
						onNavigate={() => beginCatalogueNavigation("product")}
						className={cn(
							DETAIL_LINK,
							listing && "text-cta border-cta/40 hover:border-cta hover:bg-cta/5 gap-2",
						)}
					>
						<ProductLinkProgress />
						{product.tyreFit?.kind === "ask"
							? tTyre("buttonAsk")
							: isSet
								? tListing("viewSet")
								: tCommon("viewDetail")}
						{listing && <ArrowRightIcon className="size-4 shrink-0" aria-hidden />}
					</Link>
				)}
			</div>
		</article>
	);
}
