import { cn } from "@/lib/utils";

/** The few looks the ratings, reviews and questions share. Everything is made of the tokens of `brand.css`. */

export const CARD =
	"border-border-subtle bg-surface-card rounded-sm border p-5 shadow-xs sm:px-8 sm:py-7 lg:px-10";

export const HEADING = "text-text-primary text-xl font-bold tracking-[-0.02em] text-balance sm:text-2xl";

export const FIELD =
	"border-border-default bg-surface-card text-text-primary placeholder:text-text-tertiary focus-visible:ring-ring aria-[invalid]:border-status-danger min-h-11 w-full rounded-xs border px-3 py-2 text-base focus-visible:ring-2 focus-visible:outline-hidden";

/** `@tailwindcss/forms` paints a ticked box with the text colour, so the green has to be a text colour. */
export const TICK = "text-primary focus:ring-ring rounded-2xs size-5 shrink-0";

export const LINK =
	"text-text-link hover:text-text-link-hover focus-visible:ring-ring rounded-xs underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden";

/** A link or a button that looks like a line of text but is as tall as a finger. */
export const TEXT_BUTTON = cn(LINK, "inline-flex min-h-11 items-center gap-1.5 text-sm font-medium");

/** The one main action of a page is the green one; everything beside it is an outline. */
export const buttonLook = (kind: "main" | "plain", className?: string): string =>
	cn(
		"focus-visible:ring-ring focus-visible:ring-offset-background inline-flex min-h-11 items-center justify-center gap-2 rounded-xs px-5 text-center text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-60",
		kind === "main"
			? "bg-primary text-primary-foreground hover:bg-cta-hover"
			: "border-border-default bg-surface-card text-text-primary hover:border-brand hover:text-brand border",
		className,
	);

const NOTE = {
	plain: "bg-surface-muted text-text-secondary",
	info: "border-status-info-border/40 bg-status-info-bg text-status-info border",
	good: "border-status-success-border bg-status-success-bg text-status-success border",
	warn: "border-status-warning-border/50 bg-status-warning-bg text-status-warning border",
	bad: "border-status-danger-border/40 bg-status-danger-bg text-status-danger border",
} as const;

export const noteLook = (kind: keyof typeof NOTE, className?: string): string =>
	cn("rounded-xs px-4 py-3 text-sm leading-relaxed", NOTE[kind], className);
