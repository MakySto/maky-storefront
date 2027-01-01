import { Star } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Five stars, filled to `value`. A picture only: whoever draws it writes the number beside it, so a screen
 * reader hears the rating once. One star is as big as the text (`1em`), so a font size sets the size.
 *
 * A star is clipped, not rounded, so a 4.3 does not show as something the shop cannot support.
 */
export function Stars({ value, className }: { value: number; className?: string }) {
	const clamped = Math.min(Math.max(value, 0), 5);
	return (
		<span className={cn("inline-flex shrink-0 items-center gap-0.5", className)} aria-hidden>
			{[0, 1, 2, 3, 4].map((i) => {
				const fill = Math.min(Math.max(clamped - i, 0), 1);
				return (
					<span key={i} className="relative inline-block size-[1em]">
						<Star className="text-border-strong absolute inset-0 size-[1em]" />
						{fill > 0 && (
							<span className="absolute inset-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
								<Star className="text-status-success size-[1em] max-w-none fill-current" />
							</span>
						)}
					</span>
				);
			})}
		</span>
	);
}

/**
 * The mean of a product on a card, as stars and a number, with how many people voted.
 *
 * Renders NOTHING without a vote: empty stars would read as "rated zero", which is a claim about the product
 * rather than an absence of data.
 */
export function StarRating({
	mean,
	count,
	label,
	className,
}: {
	/** As it is shown: "4,6". */
	mean: string | null;
	count: number;
	/** The whole sentence for a screen reader: "4,6 z 5, 28 hodnotení". */
	label: string;
	className?: string;
}) {
	if (!mean || count < 1) return null;
	return (
		<span className={cn("inline-flex items-center gap-1.5", className)}>
			<Stars value={Number(mean.replace(",", "."))} className="text-sm" />
			<span aria-hidden className="text-text-secondary text-xs tabular-nums">
				{mean} <span className="text-text-tertiary">({count})</span>
			</span>
			<span className="sr-only">{label}</span>
		</span>
	);
}
