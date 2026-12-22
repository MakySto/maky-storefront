import { getTranslations } from "next-intl/server";
import { BadgeCheckIcon, CarIcon, HeadsetIcon, ShieldCheckIcon, TruckIcon } from "lucide-react";
import { getLocaleFromChannel } from "@/config/locale";
import { stockedBrandSlugs } from "@/lib/brands/catalog";
import { cn } from "@/lib/utils";

/**
 * The four short promises of the shop — each one a standing fact.
 *
 * Deliberately no delivery time: today's 5–10 days is a temporary state before the warehouse
 * link, and a global strip would outlive it (owner, 2026-09-24). Shipping is described the way
 * CLAUDE.md §9 allows — the price depends on the product and shows in the cart. No invented
 * guarantee, and no claim that everything is a complete set.
 *
 * One list, three settings, as the approved pages place it:
 *
 * - `hero` — the homepage service strip next to the makers;
 * - `banner` — the foot of a category banner, desktop only (a phone's banner has no room);
 * - `band` — the warm strip that closes a listing, the brown icons drawn without a ring.
 */
/** The makers `home.benefitBrandsText` names ("Thule, Yakima, Menabo a ďalšie") — keep in step. */
const NAMED_BRANDS: readonly string[] = ["thule", "yakima", "menabo"];

/**
 * Whether this market sells every maker the brands promise names. Abroad none of them is sold
 * (2026-09-25: the foreign channels hold only the Nordrive sets), and "Bewährte Marken: Thule,
 * Yakima, Menabo und mehr" stood over a shop without one of them. A fault makes no claim,
 * and neither does a market nobody has counted yet: a strip of promises holds no page.
 */
async function claimsNamedBrands(channel: string): Promise<boolean> {
	try {
		const stocked = await stockedBrandSlugs(channel, { waitBriefly: true });
		return NAMED_BRANDS.every((slug) => stocked.has(slug));
	} catch {
		return false;
	}
}

export async function HeroBenefits({
	channel,
	variant = "hero",
}: {
	channel: string;
	variant?: "hero" | "banner" | "band";
}) {
	const [t, brands] = await Promise.all([
		getTranslations({ locale: getLocaleFromChannel(channel), namespace: "home" }),
		claimsNamedBrands(channel),
	]);
	const items = [
		{ icon: HeadsetIcon, title: t("benefitAdviceTitle"), text: t("benefitAdviceText") },
		// Where the named makers are not sold, the promise every market can keep: sets chosen
		// for the car, by model and roof.
		brands
			? { icon: BadgeCheckIcon, title: t("benefitBrandsTitle"), text: t("benefitBrandsText") }
			: { icon: CarIcon, title: t("benefitFitTitle"), text: t("benefitFitText") },
		{ icon: TruckIcon, title: t("benefitShippingTitle"), text: t("benefitShippingText") },
		{ icon: ShieldCheckIcon, title: t("benefitWarrantyTitle"), text: t("benefitWarrantyText") },
	];

	const list = (
		<ul
			className={cn(
				"grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4 lg:gap-8",
				variant === "hero" && "max-w-page mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8",
				variant === "banner" && "mt-8 hidden lg:grid",
				variant === "band" &&
					"max-w-page mx-auto px-4 py-6 wrap-anywhere max-[24rem]:grid-cols-1 sm:px-6 lg:px-8 lg:py-7",
			)}
		>
			{items.map(({ icon: Icon, title, text }) => (
				<li
					key={title}
					className={cn(
						"flex min-w-0 items-center gap-3",
						variant === "hero" && "max-sm:flex-col max-sm:items-start",
					)}
				>
					{variant === "band" ? (
						<Icon className="text-brand h-8 w-8 shrink-0" strokeWidth={2} aria-hidden="true" />
					) : (
						<span
							className={cn(
								"flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2",
								variant === "hero"
									? "bg-surface-muted text-brand border-0"
									: "border-copper-300/80 text-text-inverse bg-scrim/25 backdrop-blur-sm",
							)}
						>
							<Icon className="h-5 w-5" strokeWidth={2.25} aria-hidden="true" />
						</span>
					)}
					<span className="min-w-0">
						<span
							className={cn(
								"block text-sm leading-tight font-bold",
								variant === "hero" && "text-text-primary",
								variant === "banner" && "text-text-inverse",
								variant === "band" && "text-text-primary sm:text-[0.9375rem]",
							)}
						>
							{title}
						</span>
						<span
							className={cn(
								"mt-0.5 block text-xs leading-snug sm:text-[0.8125rem]",
								variant === "hero" && "text-text-secondary",
								variant === "banner" && "text-text-inverse/80",
								variant === "band" && "text-text-secondary",
							)}
						>
							{text}
						</span>
					</span>
				</li>
			))}
		</ul>
	);

	if (variant === "banner") return list;
	return (
		<div
			className={cn(
				variant === "hero" && "border-border-default bg-surface-card border-y",
				variant === "band" && "bg-surface-muted border-border-subtle border-y print:hidden",
			)}
		>
			{list}
		</div>
	);
}
