"use client";

import { ArrowRight } from "lucide-react";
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
	return (
		<>
			{/* The room the fixed bar covers, taken only where a bar is drawn: a step whose order button is its own
			    (card, cash on delivery) ends where its content ends, with no empty band under it. */}
			<div
				aria-hidden
				data-mobile-sticky-spacer
				className="h-[calc(6.5rem+env(safe-area-inset-bottom))] md:hidden"
			/>
			<div className="border-border bg-card fixed inset-x-0 bottom-0 z-50 border-t px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:hidden">
				{total && (
					<p className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-semibold">
						{t("total")}
						<span className="text-xl font-extrabold tracking-tight tabular-nums">{total}</span>
					</p>
				)}
				<Button
					type="submit"
					disabled={disabled || isLoading}
					className="h-auto min-h-13 w-full rounded-sm text-base leading-tight font-bold text-balance whitespace-normal"
				>
					{isLoading && <LoadingSpinner />}
					{label}
					{!isLoading && !total && <ArrowRight className="size-5 shrink-0" aria-hidden />}
				</Button>
			</div>
		</>
	);
}
