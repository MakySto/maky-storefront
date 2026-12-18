"use client";

import Link from "next/link";
import { ShoppingCart, ArrowLeft, ShoppingBag } from "lucide-react";
import { useTranslations } from "next-intl";
import { CheckoutHeader } from "@/checkout/views/saleor-checkout/checkout-header";

export const EmptyCartPage = () => {
	const tCart = useTranslations("cart");
	const tCommon = useTranslations("checkout.common");
	return (
		<div className="bg-background min-h-screen">
			{/* Header */}
			<CheckoutHeader />

			{/* Main content */}
			<main className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
				<div className="mx-auto max-w-md">
					<div className="border-border bg-card rounded-lg border p-8 text-center shadow-sm">
						{/* Icon */}
						<div className="bg-surface-accent text-brand mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full">
							<ShoppingCart className="text-brand h-8 w-8" />
						</div>

						{/* Title */}
						<h1 className="text-foreground mb-3 text-2xl font-bold tracking-tight">{tCart("emptyCart")}</h1>

						{/* Message */}
						<p className="text-muted-foreground mb-6 leading-relaxed">{tCart("emptyCartHint")}</p>

						{/* Actions */}
						<div className="flex flex-col gap-3">
							<Link
								href="/"
								className="hover:bg-primary/90 bg-primary text-primary-foreground focus-visible:ring-ring inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-sm font-semibold shadow-xs transition-all duration-200 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
							>
								<ShoppingBag className="h-4 w-4" />
								{tCart("startShopping")}
							</Link>
							<button
								onClick={() => history.back()}
								className="text-muted-foreground hover:text-foreground flex min-h-11 items-center justify-center gap-2 text-sm transition-colors"
							>
								<ArrowLeft className="h-4 w-4" />
								{tCommon("back")}
							</button>
						</div>
					</div>
				</div>
			</main>
		</div>
	);
};
