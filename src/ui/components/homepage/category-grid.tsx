"use client";

import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { CategoryIcon } from "@/ui/components/shared/category-icons";
import { HomeHeading } from "./home-heading";
import { ArrowUpRightIcon } from "lucide-react";
import { marketHref } from "@/lib/channel-map";
import { categoriesFor } from "@/config/categories";
import { categoryUrlFor } from "@/config/category-routes";
import { cn } from "@/lib/utils";
import { tileLayout } from "./category-grid-layout";

/**
 * One tile's picture: a `scene` is a photograph that fills the tile; a `studio` picture is the
 * category's product cut-out on white, shown whole on a warm ground — never cropped and never
 * passed off as a lifestyle photo.
 */
export type CategoryTilePhoto = {
	readonly url: string;
	readonly position: string;
	readonly kind: "scene" | "studio";
};

export type CategoryTilePhotos = Readonly<Record<string, CategoryTilePhoto>>;

/** One tagline per category, from the `home` messages. */
const TAGLINES: Readonly<Record<string, string>> = {
	roofRacks: "tileRoofRacks",
	roofBoxes: "tileRoofBoxes",
	bikeCarriers: "tileBikeCarriers",
	skiCarriers: "tileSkiCarriers",
	roofTents: "tileRoofTents",
	carFridges: "tileCarFridges",
	snowChains: "tileSnowChains",
};

/** Keep the labels on a solid surface. Photos, studio cutouts and the icon fallback
 * occupy the same space so deferred photos never move the catalogue.
 * Native lazy loading starts visible tiles at layout. Eager images add extra preloads
 * to the document head and compete with the hero on the first connection. */
export function CategoryGrid({
	photos,
	offered,
}: {
	photos: CategoryTilePhotos | null;
	/**
	 * The slugs this market sells (`lib/market-assortment.ts`), read once by the page so the
	 * fallback and the tiles with their photos show the same set. A tile for a shelf the market
	 * does not have led to "Seite nicht gefunden" in eleven markets (2026-09-25).
	 */
	offered: readonly string[];
}) {
	const t = useTranslations("nav");
	const th = useTranslations("home");
	const params = useParams<{ channel: string }>();
	const channel = params.channel;
	const categories = categoriesFor("home").filter((category) => offered.includes(category.slug));
	// Every count fills its rows (`tileLayout`). Seven tiles share one row from xl, each about 180px
	// wide: the name steps down a size so that "Autochladničky" stays inside its tile.
	const layout = tileLayout(categories.length);
	if (categories.length < 2) return null;

	return (
		<section id="categories" className="max-w-page mx-auto scroll-mt-0 px-4 pt-8 sm:px-6 sm:pt-12 lg:px-8">
			<HomeHeading>{th("categoriesTitle")}</HomeHeading>
			<ul role="list" className={cn("mt-5 grid gap-3 sm:mt-6 sm:gap-4", layout.grid)}>
				{categories.map((category, index) => {
					const photo = photos?.[category.slug];
					const tagline = TAGLINES[category.key];
					// In a two-column layout a final unpaired shelf takes the entire last row.
					const lastOdd = categories.length % 2 === 1 && index === categories.length - 1;
					return (
						<li key={category.key} className={cn("min-w-0", lastOdd && "col-span-2 md:col-span-1")}>
							<Link
								href={marketHref(channel, categoryUrlFor(channel, category.slug))}
								className={cn(
									"group border-border-default bg-surface-card hover:border-brand/50 focus-visible:ring-ring flex h-full flex-col overflow-hidden rounded-md border transition-[box-shadow,border-color] hover:shadow-lg focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
									lastOdd && "max-md:flex-row max-md:items-center",
								)}
							>
								<div
									className={cn(
										"bg-surface-muted relative isolate w-full overflow-hidden",
										layout.tile,
										"max-md:aspect-[4/3]",
										categories.length > 3 && "md:aspect-[4/3] xl:aspect-[6/5]",
										lastOdd && "max-md:w-[48%] max-md:shrink-0",
									)}
								>
									{photo?.kind !== "scene" && (
										<div
											aria-hidden
											className="art-mountains bg-sand-500/40 absolute inset-x-0 bottom-0 h-3/4"
										/>
									)}
									{photo ? (
										<Image
											src={photo.url}
											alt=""
											fill
											loading="lazy"
											sizes={layout.sizes}
											style={{ objectPosition: photo.position }}
											className={cn(
												"motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-out motion-safe:group-hover:scale-105",
												photo.kind === "scene" ? "object-cover" : "object-contain p-2.5 mix-blend-multiply",
											)}
										/>
									) : (
										<CategoryIcon
											categoryKey={category.key}
											className="text-brand absolute inset-0 m-auto w-2/5"
										/>
									)}
								</div>
								<div className="relative flex min-w-0 flex-1 flex-col p-3 sm:p-4 xl:p-3.5">
									<span
										className={cn(
											"text-text-primary group-hover:text-brand text-[0.9375rem] leading-tight font-bold tracking-[-0.02em] break-words transition-colors sm:text-lg",
											layout.crowded && "xl:text-base",
										)}
									>
										{t(category.key)}
									</span>
									{tagline && (
										<span className="text-text-secondary mt-1.5 text-[0.8125rem] leading-snug text-pretty break-words">
											{th(tagline)}
										</span>
									)}
									<ArrowUpRightIcon
										aria-hidden
										strokeWidth={2}
										className="text-brand bg-surface-card absolute -top-8 right-2 hidden size-7 translate-y-1 rounded-full p-1.5 opacity-0 shadow-xs transition-all group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 motion-reduce:transition-none md:block"
									/>
								</div>
							</Link>
						</li>
					);
				})}
			</ul>
		</section>
	);
}
