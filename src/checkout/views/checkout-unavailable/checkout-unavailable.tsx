"use client";

import { type FallbackProps } from "react-error-boundary";
import Link from "next/link";
import { RotateCcw, ShoppingBag } from "lucide-react";
import { useTranslations } from "next-intl";
import { CheckoutHeader } from "@/checkout/views/saleor-checkout/checkout-header";

/**
 * The checkout could not be shown, and the cart is still there: Saleor did not answer the first read
 * (`checkout-gate`), or the page itself failed while it was drawn (the error boundary of `CheckoutApp`).
 * The way on is to load the same address again, so "try again" is the main action and nothing here says
 * that the purchase is gone.
 */
export const CheckoutUnavailable = (_props: Partial<FallbackProps>) => {
	const t = useTranslations("checkout.unavailable");
	const tCart = useTranslations("cart");
	const tCommon = useTranslations("common");
	return (
		<div className="bg-background min-h-screen">
			<CheckoutHeader />

			<main className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
				<div className="mx-auto max-w-md">
					<div
						className="border-border bg-card rounded-lg border p-8 text-center shadow-sm"
						data-testid="checkout-unavailable"
					>
						<div className="bg-surface-accent text-brand mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full">
							<RotateCcw className="text-brand h-8 w-8" aria-hidden />
						</div>

						<h1 className="text-foreground mb-3 text-2xl font-bold tracking-tight">{t("title")}</h1>
						<p role="status" className="text-muted-foreground mb-6 leading-relaxed">
							{t("message")}
						</p>

						<div className="flex flex-col gap-3">
							<button
								type="button"
								onClick={() => window.location.reload()}
								className="hover:bg-primary/90 bg-primary text-primary-foreground focus-visible:ring-ring inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-sm font-semibold shadow-xs transition-all duration-200 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
							>
								<RotateCcw className="h-4 w-4" aria-hidden />
								{tCommon("retry")}
							</button>
							<Link
								href="/"
								className="text-muted-foreground hover:text-foreground inline-flex min-h-11 items-center justify-center gap-2 text-sm transition-colors"
							>
								<ShoppingBag className="h-4 w-4" aria-hidden />
								{tCart("continueShopping")}
							</Link>
						</div>
					</div>
				</div>
			</main>
		</div>
	);
};
