"use client";

import { useLayoutEffect, useRef } from "react";
import Link from "next/link";
import { LayoutGrid, Wrench, Settings2, Truck } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SubcategoryChip {
	readonly id: string;
	readonly baseSlug?: string;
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

/** The same side profile in each drawing makes the three mounting points easy to compare.
 * Use Saleor’s base slug so a translated label or URL cannot change its meaning. */
function MountIcon({ slug, all }: { slug?: string; all: boolean }) {
	const icon = "size-[1.125rem] shrink-0";
	if (all) return <LayoutGrid aria-hidden className={icon} />;
	if (slug === "prislusenstvo-k-nosicom-bicyklov" || slug === "prislusenstvo-k-stresnym-boxom")
		return <Settings2 aria-hidden className={icon} />;
	if (slug === "nahradne-diely-k-nosicom-bicyklov" || slug === "diely-stresnych-nosicov")
		return <Wrench aria-hidden className={icon} />;
	if (slug === "stresne-nosice-a-kose-na-dodavky") return <Truck aria-hidden className={icon} />;

	const mount =
		slug === "nosice-bicyklov-na-strechu"
			? "M13 6h13m-11 0v2m9-2v2"
			: slug === "nosice-bicyklov-na-tazne-zariadenie"
				? "M32 20h6v-8m-3 0h5"
				: slug === "nosice-bicyklov-na-zadne-dvere"
					? "M30 7l5 8h4m-6-4h5"
					: null;
	if (!mount) return null;
	return (
		<svg
			aria-hidden
			className="h-6 w-9 shrink-0"
			fill="none"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			viewBox="0 0 42 26"
		>
			<g strokeWidth="1.7">
				<path d="M5 20H2v-4q0-2 2-2l5-1 5-4h12l4 5 1 6h-3M11 20h11M11 14h16m-8 0V9" />
				<circle cx="8" cy="20" r="2.6" />
				<circle cx="25" cy="20" r="2.6" />
			</g>
			<path d={mount} strokeWidth="2.4" className="text-brand group-aria-[current=page]:text-copper-200" />
		</svg>
	);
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
	const row = useRef<HTMLUListElement>(null);
	const current = chips.find((chip) => chip.current)?.href;
	useLayoutEffect(() => {
		const rail = row.current;
		const active = rail?.querySelector('[aria-current="page"]');
		if (!rail || !active) return;
		// Scroll the row only. scrollIntoView would also push the banner out of sight.
		const reveal = () => {
			if (rail.scrollWidth <= rail.clientWidth) return;
			const viewport = rail.getBoundingClientRect();
			const rect = active.getBoundingClientRect();
			if (rect.left < viewport.left + 8 || rect.right > viewport.right - 8) {
				rail.scrollLeft += rect.left - viewport.left - (viewport.width - rect.width) / 2;
			}
		};
		reveal();
		const resize = new ResizeObserver(reveal);
		resize.observe(rail);
		resize.observe(active);
		return () => resize.disconnect();
	}, [current]);

	return (
		<nav aria-label={label}>
			<ul
				ref={row}
				className={cn(
					"scrollbar-hide -mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto overscroll-x-contain px-4 sm:mx-0 sm:snap-none sm:flex-wrap sm:px-0",
					chips.length <= 7 && "xl:flex-nowrap",
				)}
			>
				{chips.map((chip) => (
					<li
						key={chip.id}
						className={cn(
							"max-w-[85%] shrink-0 snap-start sm:max-w-full",
							chips.length > 3 && "sm:grow",
							chip.label !== null && "xl:min-w-0 xl:shrink",
						)}
					>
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
								"group relative inline-flex h-full min-h-12 w-full items-center justify-center gap-2 rounded-sm border px-3 py-2 text-center text-sm leading-tight font-semibold text-pretty [overflow-wrap:anywhere] transition-colors lg:min-h-14 lg:px-2 xl:px-3",
								"focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset",
								chip.current
									? "border-brand bg-brand text-brand-text shadow-xs"
									: chip.vehicleCount === 0
										? "border-border-default text-text-tertiary hover:border-brand hover:text-brand"
										: "border-border-default bg-surface-card text-text-primary hover:border-brand hover:text-brand hover:bg-copper-50",
							)}
						>
							<MountIcon slug={chip.baseSlug} all={chip.label === null} />
							{chip.label ?? allLabel}
							{typeof chip.vehicleCount === "number" ? (
								<>
									<span
										aria-hidden="true"
										className={cn(
											"rounded-2xs min-w-[1.5rem] shrink-0 px-1.5 py-0.5 text-center text-xs font-bold whitespace-nowrap tabular-nums",
											chip.current
												? "bg-brand-text text-brand"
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
