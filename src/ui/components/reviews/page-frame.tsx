import { type Metadata } from "next";
import { type ReactNode } from "react";
import { getLocaleFromChannel } from "@/config/locale";
import { reviewsCopy, type ReviewsCopy } from "@/lib/reviews/copy";
import { cn } from "@/lib/utils";

/** The texts of the market in the address, whether or not the feature is switched on there. */
export async function copyFor(params: Promise<{ channel: string }>): Promise<{
	channel: string;
	copy: ReviewsCopy | null;
}> {
	const { channel } = await params;
	return { channel, copy: reviewsCopy(getLocaleFromChannel(channel)) };
}

/** A page of one customer: in no index, and its address goes to no other site. */
export const privatePage = (title: string | undefined): Metadata => ({
	...(title ? { title } : {}),
	robots: { index: false, follow: false },
	referrer: "same-origin",
});

export const PageFrame = ({ children, className }: { children: ReactNode; className?: string }) => (
	<section className={cn("mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-10", className)}>
		{children}
	</section>
);

export const PageTitle = ({ children }: { children: ReactNode }) => (
	<h1 className="text-text-primary text-2xl font-extrabold tracking-[-0.03em] text-balance sm:text-3xl">
		{children}
	</h1>
);

/** Keeps the height while the private part is on its way, so nothing below it jumps. */
export const Waiting = () => (
	<div aria-hidden className="min-h-96 space-y-4">
		<div className="bg-surface-muted h-9 w-2/3 rounded-xs" />
		<div className="bg-surface-muted h-5 w-full rounded-xs" />
		<div className="bg-surface-muted h-12 w-40 rounded-xs" />
	</div>
);
