import { Check } from "lucide-react";
import type { ComponentType, ReactNode } from "react";

import { cn } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";

type ListingIcon = ComponentType<{ className?: string; "aria-hidden"?: "true" }>;

/**
 * Keep the saved choice and its edit action together even when the switch moves to
 * the next row. A saved choice need not be applied, so only a narrowed list gets
 * the green check. Status messages and exceptions stay next to the choice.
 */
export function ListingSelection({
	icon: Icon,
	narrowed = false,
	children,
	edit,
	controls,
	className,
	testId,
	reason,
}: {
	icon: ListingIcon;
	narrowed?: boolean;
	children: ReactNode;
	edit: ReactNode;
	controls?: ReactNode;
	className?: string;
	testId?: string;
	reason?: string;
}) {
	return (
		<div
			data-testid={testId}
			data-reason={reason}
			className={cn(
				"border-border-default bg-surface-card flex flex-col gap-3 rounded-md border p-3 shadow-xs sm:px-5 lg:flex-row lg:items-center lg:gap-5",
				className,
			)}
		>
			<div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-4">
				<span
					className={cn(
						"relative hidden size-10 shrink-0 place-items-center rounded-sm sm:grid sm:size-11",
						narrowed
							? "bg-status-success-bg text-status-success min-[23rem]:grid"
							: "bg-surface-accent text-brand",
					)}
				>
					<Icon className="size-6" aria-hidden="true" />
					{narrowed && (
						<span className="bg-status-success text-cta-text ring-surface-card absolute right-0 bottom-0 grid size-4 place-items-center rounded-full ring-2">
							<Check className="size-3" strokeWidth={3} aria-hidden="true" />
						</span>
					)}
				</span>
				<div className="text-text-primary min-w-0 flex-1 text-sm leading-snug font-medium wrap-anywhere sm:flex-initial">
					{children}
				</div>
				<div className="max-w-[35%] text-end leading-tight wrap-anywhere sm:ml-2">{edit}</div>
			</div>
			{controls && (
				<div className="border-border-default min-w-0 text-center lg:max-w-[50%] lg:border-l lg:pl-5">
					{controls}
				</div>
			)}
		</div>
	);
}

/**
 * The two-way switch of a listing that can be narrowed to what fits the shopper: "for my car" | "all vehicles" on a
 * roof-rack shelf, "for my tyres" | "all chains" on the snow-chain shelf.
 *
 * The selected side is filled and the other is plain, in two different colours (green for the list that is checked
 * against what the shopper told us, the brand's own for "all"), so a glance says which list this is without reading a
 * sentence. A real link on each side: the unselected one switches, the selected one is `aria-current` and goes
 * nowhere new. Both are URLs, so the state is shareable and survives a reload.
 *
 * One component for both, so the two filters cannot drift into two different controls.
 */
export function ListingModeSwitch({
	current,
	narrowedHref,
	allHref,
	groupLabel,
	narrowedLabel,
	allLabel,
	icon: Icon,
	testId,
}: {
	current: "narrowed" | "all";
	narrowedHref: string;
	allHref: string;
	groupLabel: string;
	narrowedLabel: string;
	allLabel: string;
	icon: ListingIcon;
	testId: string;
}) {
	// A label may wrap (and the switch shrinks to its row) where two of them do not fit side by side: on a 320px phone,
	// or in a language whose words are longer than the Slovak ones. Where they fit, nothing differs from one line.
	const segment =
		"inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-xs px-2 py-2 text-center text-sm leading-tight font-semibold text-balance wrap-anywhere transition-colors focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-hidden sm:px-4";
	return (
		<div
			role="group"
			aria-label={groupLabel}
			data-testid={testId}
			className="border-border-default bg-surface-muted grid w-full grid-cols-2 gap-1 rounded-sm border p-1 lg:inline-grid lg:w-auto lg:max-w-full"
		>
			<LinkWithChannel
				href={narrowedHref}
				prefetch={false}
				rel="nofollow"
				aria-current={current === "narrowed" ? "true" : undefined}
				className={cn(
					segment,
					current === "narrowed"
						? "bg-cta text-cta-text shadow-xs"
						: "text-text-primary hover:bg-surface-card",
				)}
			>
				<Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
				{narrowedLabel}
			</LinkWithChannel>
			<LinkWithChannel
				href={allHref}
				prefetch={false}
				rel="nofollow"
				aria-current={current === "all" ? "true" : undefined}
				className={cn(
					segment,

					current === "all"
						? "bg-brand text-brand-text shadow-xs"
						: "text-text-primary hover:bg-surface-card",
				)}
			>
				{allLabel}
			</LinkWithChannel>
		</div>
	);
}
