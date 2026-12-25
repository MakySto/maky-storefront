import { publicProductCode } from "@/lib/product-code";
import { publicEan } from "@/lib/product-ean";
import { publicComponentEans, type ComponentRole } from "@/lib/component-eans";
import { formatMoney, formatMoneyRange } from "@/lib/utils";
import { quoteInsteadOfPrice } from "@/config/quote-only";
import { quoteReferenceFor, quoteRequestHref } from "@/lib/contact/quote-request";
import { getDiscountInfo } from "@/lib/pricing";
import { informativeNetPrice } from "@/lib/informative-net-price";
import { type ProductDetailsQuery } from "@/gql/graphql";

import Link from "next/link";
import { Download } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { getLocaleFromChannel } from "@/config/locale";
import { baseSlugOfCategory, categoryUrlFor } from "@/config/category-routes";
import { shelfFitmentKind } from "@/config/fitment-shelves";
import { TYRE_SHELF_SLUG } from "@/config/tyre-shelves";
import { marketHref, REVERSE_MAP } from "@/lib/channel-map";
import { isContactFormServable } from "@/lib/contact/servable";
import { productSlug } from "@/lib/contact/validate";
import { ContactForm } from "@/ui/components/contact/contact-form";
import { AddToCart } from "./add-to-cart";
import { VariantSelectionSection } from "./variant-selection";
import { StickyBar } from "./sticky-bar";
import { PurchaseTrust } from "./purchase-trust";
import { Badge } from "@/ui/components/ui/badge";
import { QUANTITY_FALLBACK_MAX } from "@/ui/components/ui/quantity-limits";
import { addVariantToCart } from "@/ui/components/plp/actions";
import type { AddToCartResult } from "@/ui/components/plp/add-to-cart-result";
import { CartForm } from "@/ui/components/plp/cart-form";
import { AvailabilityBadge } from "@/ui/components/product/availability-badge";
import { WishlistButton } from "@/ui/components/wishlist/wishlist-button";
import { reviewedProduct } from "@/lib/reviews/subject";
import { RatingLine } from "@/ui/components/reviews/rating-line";
import { PdpCompatibility } from "@/ui/components/fitment/pdp-compatibility";
import { saleorSlugFor } from "@/config/category-routes";
import { getShelfCodes } from "@/lib/listing/shelf-codes";
import { productHref } from "@/lib/product-url";
import { tyreViewOf, type TyreAnswers } from "@/lib/tyre-size/choice";
import { readRememberedTyre } from "@/lib/tyre-size/remembered";
import { tyreFilterHref } from "@/lib/tyre-size/listing-param";
import { tyreSelectionInputFromForm } from "@/lib/tyre-size/selection";
import { applyShopOffer } from "@/lib/tyre-size/shop-offer";
import { isTyreSizeControlled } from "@/lib/tyre-size/size-index";
import type { TyreFitView } from "@/lib/tyre-size/types";
import { ecommerceItem, ecommercePayload } from "@/lib/analytics/ecommerce";
import { DataLayerEvent } from "@/ui/components/data-layer-event";
import { SetParts } from "./set-parts";
import { TyreFitRow, TyreKnowsCode, TyreSizeGate } from "./tyre-fit-box";

const MANUFACTURER_REF = "cfm:attribute:manufacturer";

type Product = NonNullable<ProductDetailsQuery["product"]>;

interface VariantSectionDynamicProps {
	/** With the base names when the page has them (`LocalizedProduct`), for the `view_item` event. */
	product: Product & { baseName?: string; baseCategoryName?: string | null };
	channel: string;
	searchParams: Promise<{ variant?: string }>;
	/** ProductSpecs renders the documents anchor only for a separate documents section. */
	hasDocuments: boolean;
	/** The product's own warranty in years when it is longer than the statutory two (`extendedWarrantyYears`). */
	warrantyYears?: number | null;
}

/** The `configurator` messages that name a set's parts ("priečniky", "pätky", "montážny kit"); none for "other". */
const COMPONENT_ROLE_MESSAGE: Record<
	ComponentRole,
	"includesBars" | "includesFeet" | "includesFittingKit" | null
> = {
	bars: "includesBars",
	feet: "includesFeet",
	kit: "includesFittingKit",
	other: null,
};

/**
 * Narrow Saleor variants to exactly what the client component declares.
 *
 * `product.variants` comes straight off the GraphQL query, so it also carries
 * `sku`, `sourceSku`, `media` and `metafield`. VariantSelectionSection is a
 * client component, so anything handed to it is serialized verbatim into the RSC
 * flight payload and shipped inside the HTML — and `sku` on this catalogue is
 * `<code>|CFMP-<internal>`, the identifier that must never reach a customer. It
 * was the third copy of that string on every PDP, next to the two in the JSON-LD,
 * readable in view-source by anyone.
 *
 * TypeScript could not catch it. Excess-property checking applies to object
 * literals, and the array was passed as a variable, so the extra fields went
 * through silently against a prop type that declares exactly these six.
 *
 * Exported so a test can pin it: the leak is invisible in the rendered page, so
 * nothing else would notice this quietly widening again.
 */
export function variantsForSelection<
	T extends {
		id: string;
		name: string;
		quantityAvailable?: number | null;
		selectionAttributes: VariantAttributes;
		nonSelectionAttributes?: VariantAttributes;
		pricing?: VariantPricing;
	},
>(variants: readonly T[]) {
	return variants.map(
		({ id, name, quantityAvailable, selectionAttributes, nonSelectionAttributes, pricing }) => ({
			id,
			name,
			quantityAvailable,
			selectionAttributes,
			nonSelectionAttributes,
			pricing,
		}),
	);
}

type VariantAttributes = Array<{
	attribute: { slug?: string | null; name?: string | null };
	values: Array<{ name?: string | null; value?: string | null }>;
}>;

type VariantPricing = {
	price?: {
		gross: { amount: number; currency: string };
		net?: { amount: number; currency: string } | null;
	} | null;
	priceUndiscounted?: { gross: { amount: number; currency: string } } | null;
} | null;

/**
 * Dynamic variant section for PDP.
 *
 * With Cache Components enabled, this component streams at request time
 * because it accesses searchParams (runtime data). The product data is
 * already cached in the static shell - this just adds the interactive parts.
 */
export async function VariantSectionDynamic({
	product,
	channel,
	searchParams,
	hasDocuments,
	warrantyYears,
}: VariantSectionDynamicProps) {
	const { variant: variantParam } = await searchParams;
	// The locale comes from the channel, not from request state. This subtree renders on the dynamic path
	// (it reads a cookie or searchParams), where `setRequestLocale` from the market layout
	// is not guaranteed to be in scope — and `i18n/request.ts` answers a missing request
	// locale with DEFAULT_LOCALE, which is Slovak. That is how a German page comes to hold
	// a Slovak label next to a German one. Asking with the locale we were handed cannot
	// drift, whatever the render path.
	const locale = getLocaleFromChannel(channel);
	const tCommon = await getTranslations({ locale, namespace: "common" });
	const tProduct = await getTranslations({ locale, namespace: "product" });
	const variants = product.variants || [];
	const isPurchasable = product.isAvailableForPurchase === true;

	const variantsForClient = variantsForSelection(variants);

	// Auto-select variant: use URL param, or auto-select if only one variant exists
	const selectedVariantID = variantParam || (variants.length === 1 ? variants[0].id : undefined);
	const selectedVariant = variants.find(({ id }) => id === selectedVariantID);

	// CFM's availability mode, from the first variant that publishes one. It
	// describes how the product is SOURCED — sale-to-order, from the supplier —
	// so every variant carries the same value and any of them answers for the
	// product. Saleor just has nowhere else to hang it.
	const productAvailabilityMode = variants.find(({ metafield }) => metafield)?.metafield;

	// Determine add-to-cart button state
	const isAddToCartDisabled = !isPurchasable || !selectedVariantID || !selectedVariant?.quantityAvailable;
	const disabledReason = !isPurchasable
		? ("unavailable" as const)
		: !selectedVariantID
			? ("no-selection" as const)
			: !selectedVariant?.quantityAvailable
				? ("out-of-stock" as const)
				: undefined;

	// Format prices
	const price = selectedVariant?.pricing?.price?.gross
		? selectedVariant.pricing.price.gross.amount === 0
			? tCommon("free")
			: formatMoney(
					selectedVariant.pricing.price.gross.amount,
					selectedVariant.pricing.price.gross.currency,
					locale,
				)
		: formatMoneyRange(
				{
					start: product.pricing?.priceRange?.start?.gross,
					stop: product.pricing?.priceRange?.stop?.gross,
				},
				locale,
			) || "";

	// Calculate discount/sale information
	const currentPrice = selectedVariant?.pricing?.price?.gross?.amount;
	const undiscountedPrice = selectedVariant?.pricing?.priceUndiscounted?.gross?.amount;
	const { isOnSale, discountPercent } = getDiscountInfo(currentPrice, undiscountedPrice);

	const compareAtPrice =
		isOnSale && selectedVariant?.pricing?.priceUndiscounted?.gross
			? formatMoney(
					selectedVariant.pricing.priceUndiscounted.gross.amount,
					selectedVariant.pricing.priceUndiscounted.gross.currency,
					locale,
				)
			: null;

	// EU markets, every product: Saleor's net under the gross, for information. Nothing on export markets, nothing
	// before a variant is chosen, nothing where Saleor's net is not below its gross.
	const net = informativeNetPrice({
		channel,
		price: selectedVariant?.pricing?.price,
	});
	const netPrice = net ? formatMoney(net.amount, net.currency, locale) : null;

	/**
	 * Upper bound for the stepper. `quantityAvailable` is CAPPED by Saleor
	 * (≈50) rather than being real stock, so it is safe as a ceiling but must
	 * never be presented to the customer as "only N left".
	 */
	const maxQuantity = selectedVariant?.quantityAvailable || undefined;

	// Manufacturer was previously reachable only by scrolling to parameter row
	// four. It is a primary buying signal on an accessory store, so it belongs
	// beside the title.
	const manufacturerValue = (product.attributes ?? []).find(
		(a) => a.attribute.externalReference === MANUFACTURER_REF,
	)?.values[0];
	const manufacturer = manufacturerValue?.name;
	// The maker's brand page (`/znacky/<slug>`), for every real maker — not for "Neznačkové".
	const manufacturerHref =
		manufacturerValue?.slug && manufacturerValue.slug !== "neznackove"
			? marketHref(channel, `/znacky/${manufacturerValue.slug}`)
			: null;

	// The declared short code, never `variant.sku` — on the roof-rack bundles the
	// SKU is that code with a CFM-internal suffix appended, and this line used to
	// print the whole thing under a "SKU:" label.
	const productCode = publicProductCode(selectedVariant ?? variants[0]);
	// The EAN, as CFM publishes it on the variant (`cfm_ean`) and only when it can be a real GTIN —
	// `publicEan` checks it again. Nothing when the product has none: a blank, never a placeholder.
	const ean = publicEan(selectedVariant ?? variants[0]);
	// A set has no EAN of its own; its parts do, and CFM publishes them beside the set (`cfm_component_eans`).
	// Shown under the set's code so the numbers on the boxes can be matched, and found by a search for one.
	const componentEans = publicComponentEans((selectedVariant ?? variants[0])?.componentEans);
	const tParts =
		componentEans.length > 0 ? await getTranslations({ locale, namespace: "configurator" }) : null;
	// A snow chain or sock is one manufacturer's code that fits many tyre sizes. The shopper gives their size once, in
	// the vehicle selector, and this page says whether the product fits it; the size travels with the add
	// (`lib/tyre-size`). Null for every other product, and for one this market cannot sell. The cookie is read only
	// for the products it is about.
	const tyreSizeControlled = isPurchasable && isTyreSizeControlled(productCode);
	const rememberedTyre = tyreSizeControlled ? await readRememberedTyre() : null;
	const tyreView = tyreSizeControlled
		? await withShopOffer(
				tyreViewOf(productCode, rememberedTyre?.size, rememberedTyre?.answers),
				channel,
				rememberedTyre?.answers ?? {},
			)
		: null;

	// A product the shop shows but cannot sell in this market offers a quote instead of a buy button: the link
	// opens the contact page with the product (its name and public code) in the URL's fragment.
	const quoted = {
		slug: product.slug,
		code: productCode,
		car: shelfFitmentKind(baseSlugOfCategory(channel, product.category) ?? "") !== null,
	};
	const quoteHref = isPurchasable
		? undefined
		: quoteRequestHref(channel, quoteReferenceFor(product.name, productCode), quoted);

	// A category that asks for a quote instead of a price, where this market does not sell the product
	// (`config/quote-only.ts`): the page shows no price, and the link above stands alone.
	const quoteOnly = quoteInsteadOfPrice({
		isPurchasable,
		categorySlug: baseSlugOfCategory(channel, product.category),
	});

	// Server action for adding to cart. `useActionState` shape, so <CartForm> can
	// render what actually happened instead of the outcome reaching a log only.
	async function addToCart(_previous: AddToCartResult | null, formData: FormData): Promise<AddToCartResult> {
		"use server";

		if (!isPurchasable) {
			return {
				status: "rejected",
				reason: "unavailable",
				message: "product is not available for purchase in this market",
			};
		}
		if (!selectedVariantID) {
			// The button is disabled without a selection; this is the tampered-form
			// path, not something a customer reaches.
			return { status: "rejected", reason: "invalid", message: "no variant selected" };
		}

		// The form is the only source of quantity, and it is user-controlled, so
		// re-clamp on the server: a tampered field must not reach the mutation.
		const parsed = Number.parseInt(String(formData.get("quantity") ?? ""), 10);
		const ceiling = maxQuantity ?? QUANTITY_FALLBACK_MAX;
		const quantity = Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), 1), ceiling) : 1;

		// One shared implementation with the listing card's action: it is the only
		// place that inspects `checkoutLinesAdd.errors`, so a domain rejection —
		// out of stock, not purchasable in this channel — stops reading as success.
		const outcome = await addVariantToCart({
			channel,
			variantId: selectedVariantID,
			quantity,
			maxQuantity,
			// What the picker sent; `addVariantToCart` decides from Saleor's own code whether the product needs it.
			tyre: tyreSelectionInputFromForm(formData),
		});

		if (outcome.status !== "added") {
			console.error(`[pdp] add to cart ${outcome.status}:`, outcome.message);
		}
		return outcome;
	}

	// The price, the availability, the quantity and the buy buttons. For a snow chain or sock they sit inside the
	// tyre-size gate, which puts the answer about the shopper's size above them and holds the buttons until the
	// choice is complete.
	const purchase = (
		<>
			{/* Add to Cart — the price, then what the catalogue says about availability, then the
				    quantity and the button. The badge renders here on the server and is handed to the
				    client component as an element. */}
			<AddToCart
				price={price}
				compareAtPrice={compareAtPrice}
				netPrice={netPrice}
				discountPercent={discountPercent}
				disabled={isAddToCartDisabled}
				disabledReason={disabledReason}
				maxQuantity={maxQuantity}
				quoteHref={quoteHref}
				quoteOnly={quoteOnly}
				beforeBuy={tyreView ? <TyreFitRow /> : undefined}
				afterBuy={tyreView ? <TyreKnowsCode /> : undefined}
				availability={
					isPurchasable ? (
						<AvailabilityBadge
							label={tCommon}
							// Falls back to the product's mode so a multi-variant product answers
							// before anything is picked. It used to render NOTHING until the
							// customer chose a variant, and a blank where availability belongs
							// reads as "in stock" — on a catalogue that holds none.
							mode={selectedVariant?.metafield ?? productAvailabilityMode}
							// A tracked positive quantity is real channel/warehouse stock and
							// overrides a stale sale-to-order metafield.
							trackInventory={selectedVariant?.trackInventory}
							// Still the SELECTED variant's, and undefined when there is no
							// selection: unknown, which resolveAvailability treats as unknown
							// rather than as zero. A hard zero on a chosen variant still wins.
							quantityAvailable={selectedVariant?.quantityAvailable}
							detailed
						/>
					) : undefined
				}
			/>

			{/* Sticky Add to Cart Bar (Mobile) */}
			{isPurchasable ? (
				<StickyBar productName={product.name} price={price} show={!isAddToCartDisabled} />
			) : null}
		</>
	);

	// The `view_item` event (`lib/analytics/ecommerce.ts`): the variant on show, under the base names. A product with
	// several variants and none chosen is reported by its first one, the one its code and EAN above are read from.
	const viewedVariant = selectedVariant ?? variants[0];
	const viewedNet = viewedVariant?.pricing?.price?.net ?? null;
	const viewItem = viewedVariant
		? ecommercePayload(
				[
					ecommerceItem({
						variantId: viewedVariant.id,
						productName: product.baseName ?? product.name,
						variantName: viewedVariant.name,
						brand: manufacturer,
						category: product.baseCategoryName ?? product.category?.name,
						unitNet: viewedNet,
						quantity: 1,
					}),
				],
				viewedNet?.currency,
			)
		: null;

	return (
		<>
			{viewItem ? <DataLayerEvent event="view_item" eventKey={viewedVariant!.id} payload={viewItem} /> : null}
			{/* The maker, any offer and the save action frame the full product name. */}
			<div className="order-1 flex items-center justify-between gap-2">
				<div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 [overflow-wrap:anywhere]">
					{manufacturer && <span aria-hidden className="bg-brand h-0.5 w-7 rounded-full" />}
					{manufacturer &&
						(manufacturerHref ? (
							<Link
								href={manufacturerHref}
								className="text-brand hover:text-brand-strong text-sm font-extrabold tracking-[0.12em] uppercase underline-offset-4 hover:underline"
							>
								{manufacturer}
							</Link>
						) : (
							<span className="text-brand text-sm font-extrabold tracking-[0.12em] uppercase">
								{manufacturer}
							</span>
						))}
					{isOnSale && (
						<Badge variant="destructive" className="text-xs">
							{tCommon("sale")}
						</Badge>
					)}
				</div>
				<WishlistButton
					productId={product.id}
					productName={product.name}
					size="large"
					className="size-11 shrink-0"
				/>
			</div>

			{/* What buyers of this exact variant gave it. In a boundary of its own (`RatingLine`), so the price
			    and the button never wait for it; nothing at all in a market without ratings. */}
			<RatingLine
				channel={channel}
				product={reviewedProduct(product, channel, selectedVariantID)}
				className="order-3 mt-3"
			/>

			{/* Codes and documents follow the summary. On phones the buy controls come first. */}
			<div className="order-7 mt-3 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 empty:hidden lg:order-3 lg:mt-4">
				{productCode && productCode !== ean && (
					<span className="text-text-secondary min-w-0 text-[0.8125rem]">
						{tProduct("sku")}:{" "}
						<span className="font-medium [overflow-wrap:anywhere] tabular-nums">{productCode}</span>
					</span>
				)}
				{ean && (
					<span className="text-text-secondary text-[0.8125rem] whitespace-nowrap">
						{productCode === ean && `${tProduct("sku")} / `}
						{tProduct(ean.length === 8 || ean.length === 13 ? "ean" : "gtin")}:{" "}
						<span className="font-medium tabular-nums">{ean}</span>
					</span>
				)}
				{hasDocuments && (
					<a
						href="#product-documents"
						className="text-brand hover:text-brand-strong focus-visible:ring-ring inline-flex min-h-7 items-center gap-1.5 text-sm font-semibold underline-offset-4 hover:underline focus-visible:ring-2"
					>
						<Download className="size-4" aria-hidden />
						{tProduct("content.navDocuments")}
					</a>
				)}
				{componentEans.length > 0 && tParts && (
					<SetParts
						parts={componentEans}
						labels={{
							heading: tProduct("setParts"),
							compactHeading: tProduct("componentEans"),
							ean: tProduct("ean"),
							roleName: (role) => {
								const key = COMPONENT_ROLE_MESSAGE[role];
								return key ? tParts(key) : null;
							},
							locale,
						}}
					/>
				)}
			</div>

			{/* Compatibility - order:4, BEFORE the price and the button (third pass, 2026-09-24): what
			    it is, for which car, whether it fits — then what it costs and the purchase. It is
			    compact (two lines for a fit), so the price and the button still make a laptop's
			    first screen. CLAUDE.md §8: near the CTA, not in the description.

			    No Suspense boundary of its own, on purpose: above the price, a box that streamed in
			    after the purchase block pushed the price and the button down (measured 2026-09-25,
			    ~280 ms late whenever the fitment memo had expired). It renders with the purchase
			    block instead, and waits for the fitment data only up to a short deadline — past it
			    the box is left out for that view (`PdpCompatibility`), so the purchase never waits
			    on the provider for long.

			    Deliberately OUTSIDE the form below it: the box carries a button, and
			    `ui/button.tsx` sets no default `type`, so a submit here would add to the cart while
			    the shopper thought they were changing their car. */}
			<PdpCompatibility
				channel={channel}
				saleorProductId={product.id}
				saleorVariantId={selectedVariant?.id}
				className="order-4 mt-5"
			/>

			{/* Use gap, not sibling margins: the sticky bar is fixed and consumes no space. */}
			<CartForm
				action={addToCart}
				className="border-border-default bg-surface-card order-5 mt-4 flex min-w-0 flex-col gap-4 rounded-md border p-3.5 shadow-sm max-[340px]:px-2.5 sm:mt-5 sm:gap-5 sm:p-5 xl:p-6"
			>
				{/* Variant Selectors */}
				<VariantSelectionSection
					variants={variantsForClient}
					selectedVariantId={selectedVariantID}
					productSlug={product.slug}
					channel={channel}
				/>

				{tyreView ? (
					// What the shopper's tyres mean for this product, in one line above the buy button. Where a button that
					// does not buy takes them: the chains that fit the size, or the people who can verify it.
					<TyreSizeGate
						view={tyreView}
						hrefs={{
							find: marketHref(
								channel,
								tyreFilterHref(
									categoryUrlFor(channel, TYRE_SHELF_SLUG),
									{},
									true,
									"size" in tyreView ? tyreView.size : null,
								),
							),
							contact: quoteRequestHref(channel, quoteReferenceFor(product.name, productCode), quoted),
						}}
					>
						{purchase}
					</TyreSizeGate>
				) : (
					purchase
				)}
			</CartForm>

			{/* A product without a buy button already asks for a quote above: one way to write to us is enough. */}
			{isPurchasable &&
				isContactFormServable(REVERSE_MAP[channel]) &&
				productSlug(product.slug, REVERSE_MAP[channel]) && (
					<div className="order-6 mt-4">
						<ContactForm
							channel={channel}
							context={{
								kind: "product",
								name: product.name,
								slug: product.slug,
								variant: publicProductCode(selectedVariant),
								car: quoted.car,
							}}
						/>
					</div>
				)}

			{/* Purchase terms stay outside the form. */}
			{isPurchasable ? (
				<div className="order-8 mt-5 sm:mt-6">
					<PurchaseTrust channel={channel} warrantyYears={warrantyYears} />
				</div>
			) : null}
		</>
	);
}

/**
 * Reads what the shop publishes in this channel for the verdicts that need it, and lets `applyShopOffer` correct the
 * verdict by it. Read only for `other` and `no-fit`; a failed read is "unknown" (`null`), never "nothing".
 */
async function withShopOffer(
	view: TyreFitView | null,
	channel: string,
	answers: TyreAnswers,
): Promise<TyreFitView | null> {
	if (view === null) return null;
	if (view.kind !== "other" && view.kind !== "no-fit") return view;

	let listed: Awaited<ReturnType<typeof getShelfCodes>> = null;
	try {
		listed = await getShelfCodes(saleorSlugFor(TYRE_SHELF_SLUG), channel);
	} catch {
		listed = null;
	}
	return applyShopOffer(view, listed, answers, (slug) => productHref(channel, slug));
}

/**
 * Skeleton fallback for variant section.
 *
 * Uses delayed visibility (300ms) to prevent flash on fast loads.
 * Part of the static shell - shows while variant data streams in.
 */
export function VariantSectionSkeleton() {
	return (
		<>
			{/* Manufacturer skeleton - order:1, delayed visibility.
			    The delay and the shimmer sit on different elements on purpose: both
			    are `animation`, so on one element the later rule in the generated
			    sheet silently wins and the other is simply lost. */}
			<div className="animate-skeleton-delayed order-1 flex h-11 items-center opacity-0">
				<div className="bg-muted h-4 w-20 animate-pulse rounded" />
			</div>

			{/* Reserve the price and buy controls at the same place as the streamed form. */}
			<div className="animate-skeleton-delayed border-border-subtle bg-surface-card order-5 mt-4 rounded-md border p-3.5 opacity-0 max-[340px]:px-2.5 sm:mt-5 sm:p-5 xl:p-6">
				<div className="animate-pulse space-y-4 sm:space-y-5">
					<div className="flex items-center justify-between">
						<div className="bg-muted h-9 w-36 rounded-sm" />
						<div className="bg-muted h-8 w-20 rounded-sm" />
					</div>
					<div className="bg-muted h-3 w-48 rounded" />
					<div className="bg-muted h-14 rounded-sm" />
				</div>
			</div>
		</>
	);
}
