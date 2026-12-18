import Link from "next/link";
import { cn } from "@/lib/utils";

export const TYRE_HEADING =
	"text-text-primary before:bg-brand flex items-center gap-3 text-xl font-extrabold tracking-[-0.025em] before:h-0.5 before:w-6 before:shrink-0 sm:text-2xl";

export const TYRE_SIZE_LINK =
	"border-border-default bg-surface-card text-text-primary hover:border-cta hover:text-cta hover:bg-status-success-bg focus-visible:ring-cta inline-flex min-h-11 items-center justify-center rounded-xs border px-2 text-sm font-semibold tabular-nums whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden";

export interface TyreWidthGroup {
	width: number;
	heading: string;
	sizes: { label: string; href: string | null }[];
}

/** Full labels keep the width, profile and rim together even when a row wraps. */
export function TyreSizeLinks({ groups, current }: { groups: TyreWidthGroup[]; current?: string }) {
	return (
		<dl className="divide-border-subtle border-border-default bg-surface-card divide-y rounded-md border">
			{groups.map(({ width, heading, sizes }) => (
				<div
					key={width}
					className="grid gap-2.5 px-3 py-3 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4 sm:px-4"
				>
					<dt className="text-brand before:bg-copper-300 flex items-center gap-2 text-sm font-bold tabular-nums before:h-4 before:w-0.5 sm:min-h-11 sm:self-start">
						{heading}
					</dt>
					<dd className="grid grid-cols-[repeat(auto-fill,minmax(6.25rem,1fr))] gap-2">
						{sizes.map(({ label, href }) =>
							href && label !== current ? (
								<Link
									key={label}
									href={href}
									prefetch={false}
									className={cn(
										TYRE_SIZE_LINK,
										groups.length === 1 && sizes.length === 1
											? "bg-cta text-cta-text hover:bg-cta-hover hover:text-cta-text"
											: "bg-surface-primary",
									)}
								>
									{label}
								</Link>
							) : (
								<span
									key={label}
									aria-current={label === current ? "page" : undefined}
									className={cn(
										"inline-flex min-h-11 items-center justify-center rounded-xs border px-2 text-sm whitespace-nowrap tabular-nums",
										label === current
											? "border-cta bg-cta text-cta-text font-bold"
											: "border-border-default text-text-tertiary border-dashed",
									)}
								>
									{label}
								</span>
							),
						)}
					</dd>
				</div>
			))}
		</dl>
	);
}
