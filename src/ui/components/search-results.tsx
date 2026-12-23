import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { SearchProduct } from "@/lib/search";
import { formatPrice, getLocaleFromChannel } from "@/config/locale";
import { quoteInsteadOfPrice } from "@/config/quote-only";
import { productHref } from "@/lib/product-url";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";
import { attachSetFacts } from "@/lib/fitment/card-facts";
import { ProductGrid } from "@/ui/components/plp/product-grid";
import { withRatings } from "@/lib/reviews/cards";

interface SearchResultsProps {
	products: SearchProduct[];
	channel: string;
}

/**
 * Renders search results from any search provider.
 * Uses the common SearchProduct type for provider independence.
 */
/** The search results as the list events of the measurement name them (`ItemListMeasurement`). */
const SEARCH_LIST = { id: "search", name: "search" } as const;

export async function SearchResults({ products, channel }: SearchResultsProps) {
	if (products.length === 0) {
		return null;
	}

	// The category listing's own card and grid: a hit shows the photograph, the maker, the
	// parameters, the price and the availability exactly as the same product does on its shelf, and
	// the reader's "Mriežka / Zoznam" choice applies here too.
	const cards = products.flatMap((product) => (product.card ? [product.card] : []));
	if (cards.length === products.length) {
		return (
			<ProductGrid
				products={await withRatings(channel, await attachSetFacts(cards, getLocaleFromChannel(channel)))}
				columns="full"
				list={SEARCH_LIST}
			/>
		);
	}

	return (
		<ul role="list" className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
			{products.map((product, index) => (
				<li key={product.id}>
					<SearchResultCard product={product} channel={channel} priority={index < 2} lcp={index === 0} />
				</li>
			))}
		</ul>
	);
}

export async function SearchResultCard({
	product,
	channel,
	priority,
	lcp,
}: {
	product: SearchProduct;
	channel: string;
	priority?: boolean;
	/** Next 16.2 `priority` does NOT imply fetchPriority="high"; only the LCP candidate gets it. */
	lcp?: boolean;
}) {
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "product" });
	const tCart = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "cart" });
	// The channel's price in the channel's market format: `3 490,00 Kč` in Czechia, not the
	// Slovak `3 490,00 CZK` every market used to get. Slovakia formats exactly as before.
	const formattedPrice = formatPrice(product.price, product.currency, getLocaleFromChannel(channel));
	// Not sold in this market, in a category that asks for a quote instead of a price (`config/quote-only.ts`).
	const quoteOnly = quoteInsteadOfPrice({
		isPurchasable: product.isPurchasable,
		categorySlug: product.categorySlug,
	});

	return (
		<Link
			href={productHref(channel, product.slug)}
			className="hover:border-foreground/20 group border-border bg-card block overflow-hidden rounded-lg border transition-colors"
		>
			{/* Image */}
			<div className="bg-muted relative aspect-square overflow-hidden">
				{product.thumbnailUrl ? (
					<ResilientProductImage
						src={product.thumbnailUrl}
						alt={product.thumbnailAlt || product.name}
						fill
						sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
						className="object-cover transition-transform duration-300 group-hover:scale-105"
						priority={priority}
						fetchPriority={lcp ? "high" : undefined}
					/>
				) : (
					<div className="text-muted-foreground flex h-full items-center justify-center">
						{t("noImageAvailable")}
					</div>
				)}
			</div>

			{/* Content */}
			<div className="p-4">
				{product.categoryName && <p className="text-muted-foreground mb-1 text-xs">{product.categoryName}</p>}
				<h3 className="text-foreground leading-tight font-medium group-hover:underline">{product.name}</h3>
				<p className="text-foreground mt-2 font-semibold">{quoteOnly ? t("requestQuote") : formattedPrice}</p>
				{/* Still a hit: the catalogue shows what the channel does not sell right now, and
				    says so, exactly as the listing card and the PDP do. */}
				{product.isPurchasable || quoteOnly ? null : (
					<p className="text-text-secondary mt-1 text-xs">{tCart("addUnavailable")}</p>
				)}
			</div>
		</Link>
	);
}
