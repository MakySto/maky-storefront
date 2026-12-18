"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { CheckoutHeader } from "@/checkout/views/saleor-checkout/checkout-header";
import { getStepNumber } from "@/checkout/views/saleor-checkout/flow";

const Bone = ({ className }: { className: string }) => (
	<div className={cn("bg-muted rounded-sm motion-safe:animate-pulse", className)} />
);

/** Keep the receipt before the summary on narrow screens, without showing a success message yet. */
export function OrderConfirmationSkeleton() {
	const t = useTranslations("checkout.common");
	return (
		<div className="bg-background motion-safe:animate-skeleton-delayed min-h-screen motion-safe:opacity-0">
			<CheckoutHeader step={getStepNumber("CONFIRMATION", true)} />
			<main className="mx-auto max-w-7xl px-4 pb-10 sm:px-6 lg:px-8">
				<span className="sr-only" role="status">
					{t("loading")}
				</span>
				<div className="space-y-3 py-6 sm:py-9 lg:py-11">
					<Bone className="h-7 w-48 max-w-full sm:h-8" />
					<Bone className="h-12 w-full max-w-xl" />
				</div>
				<div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_37%] lg:grid-rows-[auto_1fr] lg:gap-6 xl:gap-8">
					<div className="bg-card border-border space-y-4 rounded-lg border p-5 sm:p-7">
						<Bone className="h-6 w-2/3" />
						<Bone className="h-4 w-full" />
						<div className="border-border grid gap-5 border-t pt-5 sm:grid-cols-2">
							{[0, 1].map((id) => (
								<div key={id} className="space-y-2">
									<Bone className="h-5 w-2/3" />
									<Bone className="h-4 w-3/4" />
									<Bone className="h-4 w-1/2" />
								</div>
							))}
						</div>
					</div>
					<div className="bg-card border-border space-y-5 rounded-lg border p-5 lg:col-start-2 lg:row-span-2 lg:row-start-1">
						<Bone className="h-6 w-3/4" />
						<div className="flex items-center gap-4">
							<Bone className="size-16 shrink-0" />
							<Bone className="h-5 flex-1" />
						</div>
						<Bone className="h-4 w-full" />
						<Bone className="h-6 w-full" />
					</div>
					<Bone className="h-13 w-full sm:w-60" />
				</div>
			</main>
		</div>
	);
}
