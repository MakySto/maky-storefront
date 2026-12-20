"use client";

import { Mountain, RotateCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/components/ui/button";

export function AccountUnavailable({ reason = "account" }: { reason?: "account" | "orders" }) {
	const t = useTranslations("account.session");
	return (
		<section
			className={cn(
				"border-border-subtle bg-surface-card mx-auto max-w-lg rounded-2xl border px-5 py-8 text-center shadow-xs sm:px-10 sm:py-12",
				reason === "orders" ? "w-full" : "my-8 w-[calc(100%-2rem)] sm:my-16",
			)}
		>
			<div role="status">
				<div className="bg-surface-accent text-action-primary mx-auto mb-4 grid size-12 place-items-center rounded-full">
					<Mountain className="size-6" aria-hidden />
				</div>
				<h2 className="text-xl font-semibold tracking-tight text-balance sm:text-2xl">
					{t(reason === "orders" ? "ordersUnavailable" : "unavailable")}
				</h2>
				<p className="text-muted-foreground mt-2 text-sm leading-relaxed">{t("hint")}</p>
			</div>
			{/* Restart this document so a retry also checks cookies and replaces any stale account layout. */}
			<Button
				type="button"
				className="mt-6 min-h-11 gap-2 rounded-xl px-6"
				onClick={() => window.location.reload()}
			>
				<RotateCw aria-hidden className="size-4" />
				{t("retry")}
			</Button>
		</section>
	);
}
