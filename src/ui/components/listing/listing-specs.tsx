import { cn } from "@/lib/utils";

export type ListingSpec = { key: string; label: string; value: string };

/** The spec whose label the CARD supplies, because no attribute carries a name for a combined size. */
export const DIMENSIONS_SPEC_KEY = "dimensions";

/** Likewise the bars of a kit ("4 × 180 cm"), put together from a count and a length. */
export const BARS_SPEC_KEY = "bars";

/** The words of the two combined rows, in the reader's language; every other row keeps its attribute's own name. */
export function withComposedLabels(
	specs: readonly ListingSpec[],
	labels: { dimensions: string; bars: string },
): ListingSpec[] {
	return specs.map((spec) =>
		spec.key === DIMENSIONS_SPEC_KEY
			? { ...spec, label: labels.dimensions }
			: spec.key === BARS_SPEC_KEY
				? { ...spec, label: labels.bars }
				: spec,
	);
}

/**
 * The few parameters that tell two sets apart, as the shop already prints them: the label in grey on
 * the left, the value in dark text on the right, one line each — the way the product page's table and
 * the configurator's old card read. Up to four rows, one column in a card and a wrapping line of
 * pairs where the card runs wide (the list).
 *
 * Renders nothing for no rows, so a product with no parameters costs no empty block. Server-safe: no
 * state, no hooks.
 */
export function ListingSpecs({ specs, className }: { specs: readonly ListingSpec[]; className?: string }) {
	if (specs.length === 0) return null;
	return (
		<dl
			className={cn(
				"grid grid-cols-1 gap-y-1.5 text-[0.8125rem] leading-snug group-data-[view=list]/lv:sm:flex group-data-[view=list]/lv:sm:flex-wrap group-data-[view=list]/lv:sm:gap-x-6",
				className,
			)}
			data-testid="listing-specs"
		>
			{specs.map((spec) => (
				<div
					key={spec.key}
					// Keep short values beside a wrapped label, and let either side break a
					// long word if it would otherwise run off the card.
					className="grid min-w-0 grid-cols-[minmax(0,1fr)_fit-content(52%)] items-baseline gap-x-2 group-data-[view=list]/lv:sm:flex group-data-[view=list]/lv:sm:gap-1.5"
				>
					<dt className="text-text-secondary max-w-full break-words group-data-[view=list]/lv:sm:shrink-0">
						{spec.label}
					</dt>
					<dd className="text-text-primary max-w-full min-w-0 text-right font-semibold [overflow-wrap:anywhere] group-data-[view=list]/lv:sm:text-left">
						{spec.value}
					</dd>
				</div>
			))}
		</dl>
	);
}
