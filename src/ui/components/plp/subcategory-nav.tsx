import Link from "next/link";
import { cn } from "@/lib/utils";

export interface SubcategoryChip {
	readonly id: string;
	readonly href: string;
	/** Products in this category in this market — the side panel shows it, the chip does not. */
	readonly count?: number;
	/** The category's full name — the chip's accessible name. */
	readonly name: string;
	/** What the chip shows; `null` for the family's own listing, which reads `allLabel`. */
	readonly label: string | null;
	readonly current: boolean;
	/**
	 * How many of the shopper's car's sets the shelf holds, while the listing is narrowed to the car; absent for a
	 * shelf the car filter does not speak for, and without a car. A shelf with none stays a link, quieter.
	 */
	readonly vehicleCount?: number;
	/** The same number in words, for a screen reader ("12 sád pre vaše auto"). */
	readonly vehicleCountLabel?: string;
}

/**
 * The row of sub-categories under a listing's title: "Všetko", then each sub-category that
 * holds something in this market — by mount for bike carriers, the accessories apart.
 *
 * Plain links to the categories' own pages, so every chip is a real URL with its own title
 * and canonical, and the row works without JavaScript. On a phone it scrolls sideways on one
 * line instead of wrapping into a block that pushes the products down.
 */
export function SubcategoryNav({
	label,
	allLabel,
	chips,
}: {
	label: string;
	/** "Všetko" — the chip for the family's own listing. */
	allLabel: string;
	chips: readonly SubcategoryChip[];
}) {
	return (
		<nav aria-label={label}>
			<ul className="scrollbar-hide -mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
				{chips.map((chip) => (
					<li key={chip.id} className="shrink-0">
						<Link
							href={chip.href}
							aria-current={chip.current ? "page" : undefined}
							// The full name, so a screen reader hears "Nosiče bicyklov na strechu", not
							// "Na strechu" — and it still contains the visible words (WCAG 2.5.3).
							aria-label={
								(chip.label ?? allLabel) === chip.name
									? undefined
									: chip.vehicleCountLabel
										? `${chip.name}, ${chip.vehicleCountLabel}`
										: chip.name
							}
							className={cn(
								// `relative`: the count's words for a screen reader are positioned absolutely, and without a box of
								// their own they sat outside the row's scroller and widened the whole phone page to the row's length.
								"relative inline-flex h-11 min-w-[7.5rem] items-center justify-center gap-2 rounded-xs border px-5 text-sm font-semibold whitespace-nowrap shadow-xs transition-colors",
								"focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
								chip.current
									? "border-brand bg-brand text-brand-text"
									: chip.vehicleCount === 0
										? "border-border-subtle bg-surface-card text-text-tertiary hover:border-brand hover:text-brand"
										: "border-border-default bg-surface-card text-text-primary hover:border-brand hover:text-brand",
							)}
						>
							{chip.label ?? allLabel}
							{typeof chip.vehicleCount === "number" ? (
								<>
									<span
										aria-hidden="true"
										className={cn(
											"rounded-2xs min-w-[1.5rem] px-1.5 py-0.5 text-center text-xs font-bold tabular-nums",
											chip.current
												? "bg-brand-text/20 text-brand-text"
												: chip.vehicleCount === 0
													? "bg-surface-secondary text-text-tertiary"
													: "bg-status-success-bg text-status-success",
										)}
									>
										{chip.vehicleCount}
									</span>
									{chip.vehicleCountLabel ? (
										<span className="sr-only">, {chip.vehicleCountLabel}</span>
									) : null}
								</>
							) : null}
						</Link>
					</li>
				))}
			</ul>
		</nav>
	);
}
