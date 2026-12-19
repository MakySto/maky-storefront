"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { ProductCard, type ProductCardData } from "@/ui/components/plp/product-card";
import type { FeaturedTab } from "@/lib/homepage/featured-groups";

/**
 * The featured products with a tab per category among them (second pass, 2026-09-24).
 *
 * The page decides what the tabs are (`lib/homepage/featured.ts`): the categories of the owner's
 * collection, or this market's own shelves — nothing else: no "Najobľúbenejšie", which no sales
 * data backs, and no category that would open onto an empty row. With fewer than two tabs there is
 * nothing to choose and no tab row at all.
 */
export function FeaturedShowcase({
	all,
	tabs,
	allLabel,
	tabsLabel,
}: {
	/** What the "all" tab shows — and the only row when there are no tabs. */
	all: ProductCardData[];
	tabs: readonly FeaturedTab<ProductCardData>[];
	allLabel: string;
	tabsLabel: string;
}) {
	const [active, setActive] = useState<string | null>(null);

	const shown = (active && tabs.find((tab) => tab.id === active)?.products) || all;
	const tab = (id: string | null, label: string) => (
		<button
			key={id ?? "all"}
			type="button"
			role="tab"
			aria-selected={active === id}
			onClick={() => setActive(id)}
			className={cn(
				"focus-visible:ring-ring h-10 shrink-0 rounded-xs px-4 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
				active === id
					? "bg-brand text-brand-text shadow-sm"
					: "text-text-secondary hover:bg-surface-muted hover:text-text-primary",
			)}
		>
			{label}
		</button>
	);

	return (
		<>
			{tabs.length > 1 && (
				<div
					role="tablist"
					aria-label={tabsLabel}
					className="-mx-4 mt-5 flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0"
				>
					{tab(null, allLabel)}
					{tabs.map((t) => tab(t.id, t.name))}
				</div>
			)}
			{/* Keep the shop's cards without shipping the listing view switch and list measurement
			    to the homepage. Here the hero owns the image preload. On phones the next card
			    peeks in at the edge of a single swipeable row; wide screens show five across. */}
			<div className="mt-6">
				<div className="grid w-full grid-cols-1 gap-4 max-sm:-mx-4 max-sm:w-auto max-sm:snap-x max-sm:snap-mandatory max-sm:scroll-px-4 max-sm:auto-cols-[82%] max-sm:grid-flow-col max-sm:grid-cols-none max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-2 max-sm:[scrollbar-width:none] max-sm:*:snap-start sm:grid-cols-2 lg:grid-cols-4 xl:gap-5 min-[90rem]:grid-cols-5">
					{shown.map((product) => (
						<ProductCard key={product.id} product={product} purchase="stepper" />
					))}
				</div>
			</div>
		</>
	);
}
