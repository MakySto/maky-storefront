"use client";

import { SearchXIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { listingEmptyReason } from "./listing-empty-reason";

interface ListingEmptyStateProps {
	/**
	 * What the connection reports for this request — AFTER any server-side
	 * filter, BEFORE locale eligibility and before client-side filtering.
	 */
	totalCount: number;
	/** Rows this page lost because they carry no translation for this locale. */
	localeDropped: number;
	hasActiveFilters: boolean;
	onClearFilters: () => void;
}

/**
 * An empty listing has several different causes, and they are not the same
 * sentence.
 *
 * Every listing used to answer with one line — "no products match your filters"
 * plus a "clear all filters" button — no matter why it was empty. On
 * `/sk/categories/stresne-nosice`, the flagship category, that told a visitor
 * who had touched nothing that their filters were the problem, and offered them
 * a button that clears nothing and changes nothing.
 *
 * The order of these branches is load-bearing. `totalCount` comes off the
 * filtered connection — `products(filter: $filter) { totalCount }` — so a price
 * filter that matches nothing reports `totalCount: 0` for a category holding a
 * hundred products (verified against live Saleor: `stresne-boxy` reports 101
 * unfiltered and 0 under `price: {gte: 99999}`). Reading that as "this category
 * is empty" would replace one false statement with another, so the filters are
 * asked about first — and when filters really are the cause, the button that
 * clears them is the one useful thing on the page.
 *
 * The fourth cause, an upstream fault, never reaches here: the listing throws
 * so the boundary renders an error, because a Saleor outage must never be
 * rendered as "there is nothing here".
 */
export function ListingEmptyState({
	totalCount,
	localeDropped,
	hasActiveFilters,
	onClearFilters,
}: ListingEmptyStateProps) {
	const t = useTranslations("plp");
	const reason = listingEmptyReason({ totalCount, localeDropped, hasActiveFilters });

	const message =
		reason === "filtered-out"
			? t("noProductsMatch")
			: reason === "untranslated"
				? t("listingUntranslated")
				: t("listingEmpty");

	return (
		<div className="border-border-default bg-surface-card flex flex-col items-center gap-4 rounded-md border px-5 py-12 text-center">
			<span
				className="bg-surface-accent text-brand flex size-12 items-center justify-center rounded-full"
				aria-hidden
			>
				<SearchXIcon className="size-6" />
			</span>
			<p role="status" className="text-text-primary max-w-md text-base font-semibold text-balance sm:text-lg">
				{message}
			</p>
			{reason === "filtered-out" && (
				<button
					type="button"
					onClick={onClearFilters}
					className="text-brand border-brand/40 hover:border-brand hover:bg-surface-accent focus-visible:ring-ring min-h-11 rounded-sm border px-4 text-sm font-semibold transition-colors focus-visible:ring-2"
				>
					{t("clearAllFilters")}
				</button>
			)}
		</div>
	);
}
