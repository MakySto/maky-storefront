/**
 * Keep every touch target 44px wide. Labels sit below the icons on small
 * laptops and beside them when the search field has more room.
 */
export const headerActionClass =
	"group/action text-text-primary hover:bg-surface-muted hover:text-brand focus-visible:ring-ring relative inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-sm px-1 transition-colors focus-visible:ring-2 focus-visible:outline-hidden lg:h-14 lg:min-w-16 lg:flex-col lg:px-2 xl:h-12 xl:flex-row xl:gap-2.5 xl:px-3 [&_svg]:stroke-[1.8]";

export const headerActionLabelClass =
	"sr-only lg:not-sr-only lg:text-[0.8125rem] lg:leading-none lg:font-semibold lg:whitespace-nowrap xl:text-sm";
