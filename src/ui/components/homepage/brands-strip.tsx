import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowRightIcon } from "lucide-react";
import { getLocaleFromChannel } from "@/config/locale";
import { HOMEPAGE_BRAND_SLUGS, getBrands } from "@/lib/brands/catalog";
import { marketHref } from "@/lib/channel-map";
import { BrandMark } from "@/ui/components/brands/brand-mark";
import { cn } from "@/lib/utils";

import { HomeHeading } from "./home-heading";

/**
 * Homepage brand strip: the approved makers (CLAUDE.md §6) that this market actually sells, each
 * to its brand page, and a link to all of them.
 *
 * Every name clears two tests. Approved for the homepage — Thule, Nordrive, Menabo, Yakima,
 * Peruzzo, Pro-USER, Spinder, Green Valley, SnowDrive, DAC, and never Cruz, HAK-SYSTEM, GALIA,
 * ORIS or JAEGER, nor a brand that only appears in a generated mockup (Dometic, iKamper). And
 * stocked here: the list is `getBrands` — Saleor's makers counted in this channel — so a maker with no products stays out.
 *
 * A brand shows its logo once the owner publishes it in Payload's `brands` collection; until
 * then the name is set as a wordmark. A fault reading the brands hides the strip: a row of
 * links that may lead nowhere is worse than none. The same goes for a market nobody has counted
 * yet: the page does not wait for the counts, and the strip is there once they have arrived.
 */
export async function BrandsStrip({ channel }: { channel: string }) {
	const locale = getLocaleFromChannel(channel);
	const [t, tBrands] = await Promise.all([
		getTranslations({ locale, namespace: "home" }),
		getTranslations({ locale, namespace: "brands" }),
	]);
	const all = await getBrands(channel, { waitBriefly: true }).catch((error: unknown) => {
		console.warn(
			`[Homepage] brand strip left out for ${channel}:`,
			error instanceof Error ? error.message : error,
		);
		return [];
	});
	const brands = HOMEPAGE_BRAND_SLUGS.flatMap((slug) => all.filter((brand) => brand.slug === slug));
	if (brands.length === 0) return null;

	return (
		<section id="brands" className="max-w-page mx-auto px-4 py-9 sm:px-6 sm:py-12 lg:px-8">
			<div className="grid items-center gap-x-4 sm:grid-cols-[1fr_auto]">
				<HomeHeading>{t("brandsTitle")}</HomeHeading>
				<Link
					href={marketHref(channel, "/znacky")}
					className="text-brand group row-start-3 mt-3 inline-flex min-h-11 items-center justify-center gap-2 text-sm font-semibold underline-offset-4 hover:underline sm:col-start-2 sm:row-start-1 sm:mt-0"
				>
					{t("brandsAll")}
					<ArrowRightIcon
						className="size-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-1"
						aria-hidden
					/>
				</Link>
				<ul
					className={cn(
						"col-span-full row-start-2 mt-5 grid grid-cols-2 gap-3 sm:mt-6 sm:grid-cols-3 sm:gap-4",
						// Form two balanced rows for six to ten makers and keep smaller ranges together.
						brands.length <= 5 || brands.length > 8
							? "lg:grid-cols-5"
							: brands.length === 6
								? "lg:grid-cols-3"
								: "lg:grid-cols-4",
					)}
				>
					{brands.map((brand) => (
						<li key={brand.slug} className="min-w-0">
							<Link
								href={marketHref(channel, "/znacky/" + brand.slug)}
								className="group border-border-default bg-surface-card hover:border-brand/50 focus-visible:ring-ring flex h-full min-h-24 flex-col items-center justify-center gap-2 rounded-md border px-3 py-4 transition-[box-shadow,border-color] hover:shadow-md focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden lg:min-h-28"
							>
								<BrandMark
									brand={brand}
									className="group-hover:text-brand max-w-full text-center text-base leading-tight tracking-tight break-words whitespace-normal transition-colors sm:text-xl xl:text-[1.375rem]"
								/>
								<span className="text-text-secondary inline-flex items-center gap-1.5 text-xs font-medium tabular-nums sm:text-[0.8125rem]">
									{tBrands("productCount", { count: brand.productCount })}
									<ArrowRightIcon
										className="text-brand size-3.5 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-1"
										aria-hidden
									/>
								</span>
							</Link>
						</li>
					))}
				</ul>
			</div>
		</section>
	);
}
