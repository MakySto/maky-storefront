import { Suspense } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { baseSlugForCategoryId, categoryUrlFor } from "@/config/category-routes";
import { notFound, permanentRedirect } from "next/navigation";
import { connection } from "next/server";
import { type Metadata } from "next";
import { meaningfulTitle } from "@/config/brand";
import { ErrorBoundary } from "react-error-boundary";

import { getTranslations } from "next-intl/server";
import { logUpstreamError } from "@/lib/saleor/resource-outcome";
import { type ProductDetailsQuery } from "@/gql/graphql";
import { buildPageMetadata, buildProductJsonLd } from "@/lib/seo";
import { REVERSE_MAP, marketHref } from "@/lib/channel-map";
import { counterpartAlternates } from "@/lib/seo/hreflang";
import { metadataSeoTitle } from "@/lib/seo/seo-title";
import { productCounterparts } from "@/lib/seo/product-counterparts";
import { getProductMarketPresence } from "@/lib/saleor/product-presence";
import { getProductOutcome, type LocalizedProduct } from "@/lib/saleor/product-outcome";
import { baseSlugAliasTarget } from "@/lib/saleor/base-slug-alias";
import { productSubtitle } from "@/lib/product-subtitle";
import { productHref } from "@/lib/product-url";
import { loadProductTrail } from "@/lib/product-trail.server";
import { Breadcrumbs } from "@/ui/components/breadcrumbs";
import { getGalleryImages, publishedImageUrl } from "@/ui/components/pdp/gallery-images";
import { PdpVehicleApplications } from "@/ui/components/fitment/pdp-vehicle-applications";
import { ProductHighlights } from "@/ui/components/pdp/product-highlights";
import { cn } from "@/lib/utils";
import {
	ProductGallery,
	ProductManufacturer,
	ProductSpecs,
	VariantSectionDynamic,
	VariantSectionSkeleton,
	VariantSectionError,
} from "@/ui/components/pdp";
import { getLocaleFromChannel } from "@/config/locale";
import { parseProductContent, productIdsInContent, type ContentProduct } from "@/lib/editorjs";
import { resolveContentProducts } from "@/lib/content-products";
import { withGalleryPhotos } from "@/lib/gallery-photos";
import { getComparisonLabels } from "@/lib/comparison-labels";
import { getContentLabels } from "@/lib/content-labels";
import { liftPlainDocuments } from "@/lib/product-documents";
import { publicEan } from "@/lib/product-ean";
import { extendedWarrantyYears } from "@/lib/product-attributes";
import {
	layoutFor,
	liftSections,
	sheetFacts,
	templateFor,
	templateIdForCategory,
} from "@/lib/product-templates";
import { isSourceLocale } from "@/lib/saleor/exact-locale";
import { productJsonLdOptions } from "@/lib/seo/product-jsonld-options";
import { reviewedProduct } from "@/lib/reviews/subject";
import { productFacts } from "@/ui/components/reviews/facts";
import { ProductJsonLd } from "@/ui/components/reviews/product-json-ld";
import { ProductReviews } from "@/ui/components/reviews/product-reviews";
import { MarketSwitchTargets } from "@/ui/components/header/market-switch-targets";
import { withUnits } from "@/lib/text/with-units";
import { KeepTogether } from "@/ui/components/ui/keep-together";

// ============================================================================
// Data
// ============================================================================

// The page's own product comes from `@/lib/saleor/product-outcome`, the one resolver the page,
// its metadata and the crawler preflight (`/api/internal/product-outcome`) all read — so a
// crawler's status and the page it is served are decided by the same `"use cache"` entry.

// ============================================================================
// Metadata
// ============================================================================

export async function generateMetadata(props: {
	params: Promise<{ productSlug: string; channel: string }>;
}): Promise<Metadata> {
	const params = await props.params;
	const outcome = await getProductOutcome(params.productSlug, params.channel);

	if (outcome.status === "upstream-error") {
		// We could not find out whether this product exists. `noindex` and NO
		// canonical — nominating a URL we failed to verify is how a transient
		// fault turns into an indexed page — but deliberately no "not found"
		// title either, because that would be a claim we cannot support.
		return { robots: { index: false, follow: false, googleBot: { index: false, follow: false } } };
	}

	if (outcome.status === "not-found") {
		// Streaming/PPR can't set a 404 status after the shell is flushed, so the
		// noindex robots meta is the only crawler-visible not-found signal here
		// until the proxy gate lands.
		const t = await getTranslations({
			locale: getLocaleFromChannel(params.channel),
			namespace: "product",
		});
		return {
			title: t("notFoundTitle"),
			robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
		};
	}

	const product = outcome.resource;
	const locale = getLocaleFromChannel(params.channel);
	// A seoTitle that is only the shop's name is a placeholder, not a title (see `meaningfulTitle`).
	const hasExplicitSeoTitle = isSourceLocale(locale)
		? Boolean(meaningfulTitle(product.seoTitle))
		: Boolean(meaningfulTitle(product.translation?.seoTitle));
	// A title longer than Saleor's field travels in the product's metadata (`lib/seo/seo-title.ts`); the
	// field holds the version fitted to 70 characters. The whole one wins when it is there.
	const wholeSeoTitle = metadataSeoTitle(product.metadata, locale);

	// CFM's `seoDescription` is printed as it was sent; only the name, standing in for it, is trimmed.
	const hasSeoDescription = Boolean(product.seoDescription?.trim());
	const description = product.seoDescription || product.name;
	// The gallery's first image, which already falls back to the thumbnail — and already
	// leaves the "no image" placeholder out. A second `|| product.thumbnail?.url` here would
	// put the placeholder straight back as the share image.
	const cover = getGalleryImages(product, null)[0];
	const ogImage = cover && publishedImageUrl(cover);
	const priceAmount = product.pricing?.priceRange?.start?.gross?.amount;
	const priceCurrency = product.pricing?.priceRange?.start?.gross?.currency;

	const metadata = buildPageMetadata({
		channel: params.channel,
		title: wholeSeoTitle ?? meaningfulTitle(product.seoTitle) ?? product.name,
		titleSource: wholeSeoTitle || hasExplicitSeoTitle ? "seo" : "fallback",
		description,
		descriptionSource: hasSeoDescription ? "seo" : "fallback",
		image: ogImage,
		url: productHref(params.channel, product.slug),
		openGraph:
			priceAmount && priceCurrency
				? {
						"product:price:amount": String(priceAmount),
						"product:price:currency": priceCurrency,
					}
				: undefined,
	});

	// hreflang only toward live markets where this product is published AND fully translated —
	// the same exact-locale boundary decides the second, inside `getProductMarketPresence`, which
	// asks every live market in one request and is shared with the market switcher below. With
	// `sk` alone live this costs nothing and says nothing; if Saleor cannot answer, the page
	// names only itself.
	const market = REVERSE_MAP[params.channel] ?? params.channel;
	const languages = counterpartAlternates(
		market,
		await productCounterparts(product, params.channel, getProductMarketPresence),
	);
	return languages ? { ...metadata, alternates: { ...metadata.alternates, languages } } : metadata;
}

// NOTE: generateStaticParams is intentionally omitted for product pages.
// All product pages are generated on-demand via ISR instead.

// ============================================================================
// Page Component
// ============================================================================

// loading.tsx already wraps the route in Suspense. A second page-sized
// boundary would stream a second skeleton before revealing the same product.
export default async function ProductPage({
	params: paramsPromise,
	searchParams: searchParamsPromise,
}: {
	params: Promise<{ productSlug: string; channel: string }>;
	searchParams: Promise<{ variant?: string }>;
}) {
	const [params, searchParams] = await Promise.all([paramsPromise, searchParamsPromise]);

	const outcome = await getProductOutcome(params.productSlug, params.channel);

	// An upstream fault is NOT an absence. Calling notFound() here would tell the world a
	// live, buyable product is gone every time Saleor hiccups — and once the proxy gate is
	// enabled, that would be a real 404 rather than a soft one.
	//
	// Rendered rather than thrown. There is no error boundary under `[channel]`, so the throw
	// this used to be ended as React's client-side retry of the Suspense boundary and, failing
	// that, the framework's bare "Application error" screen. The metadata for the same request
	// is `noindex` with no canonical (see `generateMetadata`), and the fault is remembered for seconds
	// only, never for the length of a product entry (`cachedOutcome`).
	if (outcome.status === "upstream-error") {
		logUpstreamError("product", outcome, { slug: params.productSlug, channel: params.channel });
		return <ProductTemporarilyUnavailable channel={params.channel} productSlug={params.productSlug} />;
	}

	if (outcome.status === "not-found") {
		notFound();
	}

	const product = outcome.resource;

	// Asked for by its Slovak slug in a foreign market: the product is found (the base row is
	// looked up first), but this is not its address here. Decided from the product already read,
	// so it costs Saleor nothing. The status line is gone by now (the shell is flushed), so a
	// visitor is moved by the document itself; a crawler was answered 301 in the proxy, from the
	// same read (`lib/saleor/base-slug-alias.ts`).
	const ownSlug = baseSlugAliasTarget(params.productSlug, product, getLocaleFromChannel(params.channel));
	if (ownSlug) permanentRedirect(productHref(params.channel, ownSlug, searchParams.variant));

	const variants = product.variants || [];
	const selectedVariantId = searchParams.variant || (variants.length === 1 ? variants[0].id : undefined);
	const selectedVariant = variants.find((v) => v.id === selectedVariantId);

	const locale = getLocaleFromChannel(params.channel);
	// Only links and thumbnails inside the box depend on a second Saleor lookup. Start
	// that single read here, but let the gallery, purchase controls and documents stream
	// with the product itself. Do not fetch anything for a description without part IDs.
	const ids = productIdsInContent(product.description);
	const parts = ids.length ? resolveContentProducts(ids, params.channel, locale) : null;
	const [comparisonLabels, contentLabels] = await Promise.all([
		getComparisonLabels(locale),
		getContentLabels(locale, params.channel),
	]);
	const description = withGalleryPhotos(product.description, product.media);
	const displayedGtin = publicEan(selectedVariant ?? variants[0]);
	const renderContent = (products?: ReadonlyMap<string, ContentProduct>) =>
		parseProductContent(description, {
			displayedGtin,
			comparison: comparisonLabels,
			content: { ...contentLabels, products },
		});
	const content = renderContent();
	// The template the description names (or the generic one) decides which parts of it stand in
	// cards of their own and how the key facts and parameters are put together; a description that
	// carries pictures of its own is set as sections (`layoutFor`).
	const template = layoutFor(
		templateFor(content?.template ?? templateIdForCategory(product.category?.id)),
		content?.blocks ?? [],
	);
	const lifted = content ? liftSections(content.blocks, template) : null;
	const sections = lifted && !content?.typed ? liftPlainDocuments(lifted, contentLabels) : lifted;
	// Both passes use the same sanitizer and layout. Only inbox HTML can change:
	// the catalogue supplies a link/image, never a new block or a different title.
	const linkedDescription = parts?.then((products) => {
		if (!products.size) return null;
		const linked = renderContent(products);
		return linked ? liftSections(linked.blocks, template).description : null;
	});
	// Whatever could not be drawn as intended is said once, in the log: no text was removed, but a
	// producer that sends a block the reader cannot read should not go unnoticed — a warning that
	// is not shown least of all.
	for (const issue of content?.issues ?? []) {
		console.error(
			`[maky-content] ${JSON.stringify({ ...issue, product: product.slug, channel: params.channel })}`,
		);
	}
	const images = getGalleryImages(product, selectedVariant);
	const productAttributes = extractProductAttributes(product);
	// The warranty under the buy button: the product's own, where its template reads one (the car
	// fridges) and the attribute states more than the statutory two years; otherwise the statutory line.
	const warrantyYears = extendedWarrantyYears(productAttributes, template.warrantyRef);
	const subtitle = productSubtitle(product, locale, content?.blocks);
	const careInstructions = extractCareInstructions(product);

	// What the structured data says about the product: one function, because the feed for Google Merchant
	// has to say the same (`lib/seo/product-jsonld-options.ts`).
	const jsonLdOptions = productJsonLdOptions(product, params.channel, images);
	const productJsonLd = buildProductJsonLd(jsonLdOptions);

	// No manual LCP preload here. The gallery's first <Image> carries `priority`,
	// and next/image already emits a preload with the correct `imagesrcset` for the
	// /_next/image URL the browser actually renders. A hand-written preload of
	// `images[0].url` pointed at the RAW CDN file instead — a second, different
	// resource, fetched at high priority and never displayed. It cost the LCP image
	// ~2 s of load delay on mobile by competing for the connection.

	return (
		<div className="bg-background flex flex-col">
			{/* Own boundary: it asks the other live channels, and the product must never wait. */}
			<Suspense fallback={null}>
				<ProductSwitchTargets product={product} channel={params.channel} />
			</Suspense>
			{productJsonLd && (
				<ProductJsonLd
					channel={params.channel}
					jsonLd={productJsonLd}
					variants={jsonLdOptions.variants ?? []}
					variantId={selectedVariant?.id}
					position={variants.findIndex(({ id }) => id === selectedVariant?.id)}
				/>
			)}

			{/* max-w-7xl, like the header, the footer and the other 33 files that lay
			    out a page. This was max-w-[1480px], so on a 1440px screen the product
			    body ran the full width while the header and footer stopped 80px short
			    on each side — and the loading skeleton next door is max-w-7xl too, so
			    the page also jumped 160px wider the moment the content arrived. */}
			<div className="max-w-page mx-auto w-full flex-1 px-4 pt-2 pb-16 sm:px-6 sm:pt-4 lg:px-8 lg:pb-20">
				{/* The way back to the shelf: through the car the set is made for, or through the shelves. Its own
				    boundary, because the car comes from the catalogue release and the product must never wait for
				    it; until it arrives the line is held empty, so nothing moves and nothing wrong is shown. */}
				<Suspense fallback={<div aria-hidden className="mb-2 h-8 sm:mb-4" />}>
					<ProductBreadcrumbs channel={params.channel} product={product} />
				</Suspense>

				{/* HERO — the gallery beside the purchase block (premium redesign 2026-09): the
				    gallery takes a little over half, the purchase block the rest, both starting on
				    the same line. Description and parameters follow at full width.

				    `[&>*]:min-w-0` is load-bearing on phones. The lg template already uses
				    minmax(0,…), but below lg this is a single implicit column whose items
				    keep `min-width: auto` — so the column could not go under its own
				    min-content (365px) and the document ended up wider than a 360px
				    viewport, letting the whole page pan sideways while scrolling. */}
				<div className="grid grid-cols-1 gap-3 sm:gap-5 lg:grid-cols-[minmax(0,1.16fr)_minmax(0,1fr)] lg:gap-8 xl:gap-12 [&>*]:min-w-0">
					<ProductGallery images={images} productName={product.name} />

					<div className="flex flex-col">
						{/* What kind of product it is, in the description's own words ("Kompletný strešný kôš s
						    montážnou sadou"), for the templates that lift it: between the manufacturer row above
						    and the name (both order 2, so the document order decides). */}
						{sections?.kind && (
							<p
								className="text-brand order-2 mt-4 text-[0.8125rem] font-bold tracking-[0.1em] uppercase"
								// Text only, already escaped (`plainText` in the parser): its entities stay entities.
								dangerouslySetInnerHTML={{ __html: sections.kind }}
							/>
						)}
						{/* The whole name, never split: a roof-rack set's name carries the car and the roof
						    type, and cutting it at a dash would be guessing. Keep long names a little
						    smaller in the narrow buy column on tablets. */}
						<h1
							data-catalogue="product"
							className={cn(
								"text-text-primary order-2 mt-1 font-extrabold tracking-[-0.035em] text-pretty break-words min-[360px]:text-balance sm:mt-3",
								"text-2xl min-[360px]:text-[1.625rem] sm:text-[2.125rem]",
								product.name.length > 64 && "sm:text-[1.875rem] xl:text-[2.125rem]",
								// After the sizes: tailwind-merge drops a line height that comes BEFORE a
								// font size (Tailwind's `text-*` sets one), which left the title at the
								// body's 1.5, too loose for a multi-line product title.
								"leading-[1.14]",
							)}
						>
							{/* "CX-60" and "T-Roc" stay on one line: the heading wrapped inside them. */}
							<KeepTogether text={product.name} />
						</h1>
						{/* The product's own short summary from the catalogue — its SEO description,
						    written per product — never a slogan made up for the page. */}
						{subtitle && (
							<p className="text-text-secondary order-6 mt-5 text-base leading-relaxed text-pretty break-words lg:order-2 lg:mt-3">
								{withUnits(subtitle)}
							</p>
						)}

						<ErrorBoundary FallbackComponent={VariantSectionError}>
							<Suspense fallback={<VariantSectionSkeleton />}>
								<VariantSectionDynamic
									product={product}
									channel={params.channel}
									searchParams={searchParamsPromise}
									hasDocuments={Boolean(sections?.documents)}
									warrantyYears={warrantyYears}
								/>
							</Suspense>
						</ErrorBoundary>
					</div>
				</div>

				{/* The key features as one band across the page, under the gallery AND the buy box
				    (third pass, 2026-09-24). In the buy column they ran on below the purchase while
				    the gallery's half of the page stood empty beside them. On a phone they come
				    after the purchase row, before the description, as before. */}
				<ProductHighlights
					attributes={productAttributes}
					locale={locale}
					template={template}
					sheet={sheetFacts(sections, template)}
					className="mt-6 lg:mt-9"
				/>

				<ProductSpecs
					descriptionHtml={sections?.description}
					linkedDescription={linkedDescription}
					comparisonHtml={sections?.comparison}
					documents={sections?.documents}
					specs={sections?.specs}
					template={template}
					attributes={productAttributes}
					careInstructions={careInstructions}
					locale={locale}
					// The product's own second photo beside the description, when the gallery has one:
					// never a stock picture, never one the gallery does not already show. Not where the
					// description is set as sections: it shows its own pictures, and the gallery's file
					// is often the very one the section about the fastening shows again.
					image={
						!template.sections && images[1]
							? { url: images[1].url, alt: images[1].alt ?? product.name }
							: null
					}
				/>

				{/* Who makes it — name, postal address, e-mail — for a brand the shop has the maker's details of
				    (`lib/manufacturers`); nothing for any other. A product offered in the EU has to name its maker. */}
				<ProductManufacturer
					attributes={product.attributes ?? []}
					channel={params.channel}
					className="mt-6"
				/>

				{/* Which cars this product is documented to fit — answerable with no
				    vehicle selected, which is when most shoppers ask it. Its own
				    boundary: it reads the fitment provider, and nothing above it may
				    wait on that. */}
				<div className="mt-6">
					<Suspense fallback={null}>
						<PdpVehicleApplications saleorProductId={product.id} />
					</Suspense>
				</div>

				{/* What customers say and ask about this exact variant. Its own boundary, keyed by the variant:
				    another choice never shows the posts of the one before while it loads. */}
				<Suspense key={selectedVariantId ?? ""} fallback={null}>
					<ProductReviews
						channel={params.channel}
						product={reviewedProduct(product, params.channel, selectedVariantId)}
						facts={productFacts(productAttributes, sheetFacts(sections, template), locale)}
						className="mt-6"
					/>
				</Suspense>
			</div>
		</div>
	);
}

async function ProductBreadcrumbs({ channel, product }: { channel: string; product: LocalizedProduct }) {
	// The car comes from the fitment export and the catalogue release, which are read at request time, as the
	// vehicle box further down reads them.
	await connection();
	const trail = await loadProductTrail({ channel, product });
	// On narrow screens give the whole line to the way back. A set's trail may lead
	// through a vehicle instead of its category; keep a direct link to that shelf too.
	const back = trail.findLast((item) => item.href);
	const category = product.category;
	const shelf = category
		? marketHref(channel, categoryUrlFor(channel, baseSlugForCategoryId(category.id) ?? category.slug))
		: null;
	return (
		<div className="mb-2 flex min-w-0 items-center justify-between gap-3 sm:mb-4">
			{back?.href && (
				<Link
					href={back.href}
					className="text-brand inline-flex min-h-8 min-w-0 items-center gap-1.5 text-sm font-medium hover:underline sm:hidden"
				>
					<ChevronLeft className="size-4 shrink-0" aria-hidden />
					{back.label}
				</Link>
			)}
			<Breadcrumbs
				items={trail}
				className={cn("min-w-0 xl:[&_[aria-current=page]]:max-w-[52vw]", back && "hidden sm:block")}
			/>
			{category && shelf && !trail.some((step) => step.href === shelf) && (
				<Link href={shelf} className="text-brand max-w-[45%] text-right text-sm font-medium hover:underline">
					{category.name}
				</Link>
			)}
		</div>
	);
}

/**
 * Where this product lives in the other live markets, for the header's market switcher —
 * the same set as its hreflang cluster, from the same presence answer (`cache()`-shared
 * within the request, `"use cache"`-shared across requests).
 */
async function ProductSwitchTargets({ product, channel }: { product: LocalizedProduct; channel: string }) {
	const counterparts = await productCounterparts(product, channel, getProductMarketPresence);
	return (
		<MarketSwitchTargets paths={Object.fromEntries(counterparts.map(({ market, path }) => [market, path]))} />
	);
}

/**
 * What the page says when Saleor could not be asked about its own product: a temporary
 * error, never "this product does not exist". The retry is a plain link to the same URL, so
 * it is a fresh request and a fresh lookup — nothing about the failure was cached.
 */
async function ProductTemporarilyUnavailable({
	channel,
	productSlug,
}: {
	channel: string;
	productSlug: string;
}) {
	const locale = getLocaleFromChannel(channel);
	const [tCommon, tProduct] = await Promise.all([
		getTranslations({ locale, namespace: "common" }),
		getTranslations({ locale, namespace: "product" }),
	]);
	const buttonBase =
		"inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

	return (
		<div className="mx-auto flex min-h-[50vh] w-full max-w-7xl flex-1 flex-col items-center justify-center px-4 py-16 text-center">
			<h1 className="text-text-primary mb-6 text-2xl font-bold tracking-tight">{tCommon("error")}</h1>
			<div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
				<a
					href={marketHref(channel, `/${productSlug}`)}
					className={`${buttonBase} bg-action-primary text-action-primary-text hover:bg-action-primary-hover`}
				>
					{tCommon("retry")}
				</a>
				<a
					href={marketHref(channel)}
					className={`${buttonBase} border-border-default bg-surface-primary text-text-primary hover:bg-surface-muted border`}
				>
					{tProduct("goHome")}
				</a>
			</div>
		</div>
	);
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Attributes for the specifications table.
 *
 * The raw Saleor shape is passed through rather than flattened to
 * `{name, value}`: `formatProductAttributeValue` keys units on
 * `externalReference`, which flattening would throw away.
 *
 * Manufacturer is dropped here because it is surfaced beside the title — a
 * spec row repeating it adds nothing.
 */
function extractProductAttributes(product: NonNullable<ProductDetailsQuery["product"]>) {
	const variantAttributeSlugs = ["size", "color", "colour", "variant"];
	const internalAttributeSlugs = ["care-instructions", "care"];
	const promotedRefs = ["cfm:attribute:manufacturer"];

	return (product.attributes || [])
		.filter((attr) => attr.attribute.name)
		.filter((attr) => !variantAttributeSlugs.includes((attr.attribute.slug ?? "").toLowerCase()))
		.filter((attr) => !internalAttributeSlugs.includes((attr.attribute.slug ?? "").toLowerCase()))
		.filter((attr) => !promotedRefs.includes(attr.attribute.externalReference ?? ""))
		.filter((attr) => attr.values.some((v) => v.name?.trim()));
}

function extractCareInstructions(product: NonNullable<ProductDetailsQuery["product"]>): string | null {
	const careAttr = (product.attributes || []).find(
		(attr) =>
			attr.attribute.slug === "care-instructions" ||
			attr.attribute.slug === "care" ||
			(attr.attribute.name ?? "").toLowerCase().includes("care"),
	);

	return (
		careAttr?.values
			.map((v) => v.name)
			.filter(Boolean)
			.join(". ") || null
	);
}
