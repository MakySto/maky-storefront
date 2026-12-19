import { Fragment } from "react";
import { cn } from "@/lib/utils";
import { ListingViewRoot } from "@/ui/components/listing/listing-view";
import { ItemListMeasurement, type ItemList } from "./item-list-measurement";
import { ProductCard, type ProductCardData } from "./product-card";

/**
 * How many columns the grid may use, which depends on what shares its row. ONE on a phone,
 * everywhere (owner, 2026-09-24, third pass): these products are chosen on their facts — the
 * maker, the name that carries the car, the code, the price and the lead time — and two cards
 * to a 360px row left each of them 160px, with a photo too small to judge the product by. The
 * photo stays on top and takes the card's whole width. Two columns from 640px.
 *
 * - `listing`: beside the category filter panel — three from 1024px, four from 1440px. The
 *   homepage's five are NOT carried over; beside a panel they would be 190px wide. One
 *   full-width "Do košíka", as the approved category page draws it.
 * - `full`: search and collections, no panel — up to four, with the listing's button.
 */
export type ProductGridColumns = "listing" | "full";

const COLUMNS: Record<ProductGridColumns, string> = {
	listing: "lg:grid-cols-3 min-[90rem]:grid-cols-4",
	full: "md:grid-cols-3 xl:grid-cols-4",
};

interface ProductGridProps {
	products: ProductCardData[];
	columns?: ProductGridColumns;
	/**
	 * A heading across the grid before one product — where a category's accessories begin
	 * in its recommended order ("Príslušenstvo a náhradné diely").
	 */
	groupHeading?: { beforeProductId: string; label: string } | null;
	/**
	 * Which list this grid is, for the list events of the measurement (`ItemListMeasurement`). Without it the grid
	 * sends none.
	 */
	list?: ItemList | null;
}

/**
 * Four columns on a wide desktop, not three.
 *
 * At 1920px the old three-column grid produced enormous cards and stranded the
 * fourth product alone on its own row. The step to four also matters for what is
 * coming: this category holds four products today and around seventy once the
 * remaining catalogue lands.
 */
export function ProductGrid({ products, groupHeading, columns = "full", list = null }: ProductGridProps) {
	const grid = (
		<div
			className={cn(
				"grid w-full grid-cols-1 gap-4 sm:grid-cols-2 xl:gap-5",
				COLUMNS[columns],
				// A list is one column, whatever the width.
				"group-data-[view=list]/lv:grid-cols-1!",
			)}
		>
			{/* Exactly ONE preload. On a phone only the first row is above the fold, yet
			    `priority` on the first four
			    emitted four high-priority preloads that fought over the connection —
			    worth ~2.9 s of LCP load delay on mobile.

			    The rest stay lazy. `loading="eager"` is NOT the middle ground it looks
			    like: next/image preloads every non-lazy image, so eager produced exactly
			    the same four preload links under a different name — checked in the served
			    HTML, not assumed. Lazy images already inside the initial viewport begin
			    loading during first layout anyway, so the wider first rows lose nothing. */}
			{products.map((product, index) => (
				<Fragment key={product.id}>
					{groupHeading?.beforeProductId === product.id && (
						// Spans the row, so the accessories start on a row of their own. No rule above it
						// when it opens the page (a page of nothing but accessories).
						<h2 className="border-border-default text-text-primary before:bg-brand col-span-full mt-4 flex items-center gap-3 border-t pt-6 text-xl leading-tight font-extrabold tracking-[-0.025em] before:h-px before:w-6 before:shrink-0 first:mt-0 first:border-t-0 first:pt-0 sm:text-2xl">
							{groupHeading.label}
						</h2>
					)}
					<ProductCard product={product} priority={index === 0} purchase="button" />
				</Fragment>
			))}
		</div>
	);
	const shown = <ListingViewRoot>{grid}</ListingViewRoot>;
	return list ? (
		<ItemListMeasurement cards={products} list={list}>
			{shown}
		</ItemListMeasurement>
	) : (
		shown
	);
}
