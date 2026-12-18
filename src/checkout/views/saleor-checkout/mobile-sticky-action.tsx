"use client";

import { ArrowRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/ui/components/ui/button";
import { LoadingSpinner } from "@/checkout/ui-kit/loading-spinner";

interface MobileStickyActionProps {
	label: string;
	isLoading: boolean;
	disabled?: boolean;
	total?: string;
}

/** Submit the enclosing form exactly as on desktop. The final action keeps its statutory label. */
export function MobileStickyAction({ label, isLoading, disabled, total }: MobileStickyActionProps) {
	const t = useTranslations("checkout.summary");
	const bar = useRef<HTMLDivElement>(null);
	const spacer = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const action = bar.current;
		const space = spacer.current;
		if (!action || !space) return;
		const root = document.documentElement;
		const previousPadding = root.style.scrollPaddingBottom;
		const measure = () => {
			const height = action.offsetHeight;
			// A tall wrapped button or a landscape keyboard should leave the form usable.
			const fixed = height > 0 && height <= window.innerHeight * 0.4;
			action.style.position = fixed ? "fixed" : "static";
			action.dataset.inline = String(!fixed);
			space.style.height = fixed ? `${height}px` : "0px";
			root.style.scrollPaddingBottom = fixed ? `${height + 12}px` : previousPadding;
		};
		measure();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
		observer?.observe(action);
		window.addEventListener("resize", measure);
		return () => {
			observer?.disconnect();
			window.removeEventListener("resize", measure);
			root.style.scrollPaddingBottom = previousPadding;
		};
	}, []);
	return (
		<>
			{/* The room the fixed bar covers, taken only where a bar is drawn: a step whose order button is its own
			    (card, cash on delivery) ends where its content ends, with no empty band under it. */}
			<div
				aria-hidden
				ref={spacer}
				data-mobile-sticky-spacer
				className="h-[calc(6.5rem+env(safe-area-inset-bottom))] md:hidden"
			/>
			<div
				ref={bar}
				className="border-border bg-card fixed inset-x-0 bottom-0 z-50 border-t px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] data-[inline=true]:px-0 md:hidden"
			>
				{total && (
					<p className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-semibold">
						{t("total")}
						<span className="min-w-0 text-xl font-extrabold tracking-tight wrap-anywhere tabular-nums">
							{total}
						</span>
					</p>
				)}
				<Button
					type="submit"
					disabled={disabled || isLoading}
					className="h-auto min-h-13 w-full rounded-sm text-base leading-tight font-bold text-balance whitespace-normal @max-[18rem]/checkout:px-1"
				>
					{isLoading && <LoadingSpinner />}
					<span className="min-w-0 wrap-anywhere">{label}</span>
					{/* On the narrowest screens with enlarged text the arrow gives its room to the label, which would
					    otherwise break in the middle of a word. */}
					{!isLoading && !total && (
						<ArrowRight className="size-5 shrink-0 @max-[18rem]/checkout:hidden" aria-hidden />
					)}
				</Button>
			</div>
		</>
	);
}
