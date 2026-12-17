import { type CSSProperties, type ReactNode } from "react";
import Image from "next/image";
import { getTranslations } from "next-intl/server";
import { getLocaleFromChannel } from "@/config/locale";
import type { HeroScenery } from "@/config/storefront-imagery";
import type { SceneryImage } from "@/lib/homepage/scenery";
import { offersFullRange, type MarketAssortment } from "@/lib/market-assortment";
import { cn } from "@/lib/utils";
import { ArrowDown } from "lucide-react";

/** The page heading stays in the static shell. The selector streams in separately
 * and its light surface bridges the photograph and the catalogue. */
export async function HeroSection({
	channel,
	assortment,
	hasCategories,
	photo,
	photoName,
	look,
	vehicle,
	productCard,
}: {
	channel: string;
	/** What this market sells — the H1 and the lead name only that. */
	assortment: MarketAssortment;
	hasCategories: boolean;
	photo: SceneryImage | null;
	/**
	 * Which photo this is: the configured one's key (`heroSceneFor`), `cms` for the owner's, `null` for
	 * none. Written into `data-hero-photo`, so a check of the live page can tell which one a market got.
	 */
	photoName?: string | null;
	/** How the photo is drawn: the market's configured look, or the owner's (a graded scene). */
	look: Pick<HeroScenery, "kind" | "warm">;
	vehicle?: ReactNode;
	productCard?: ReactNode;
}) {
	const locale = getLocaleFromChannel(channel);
	const [t, nav] = await Promise.all([
		getTranslations({ locale, namespace: "home" }),
		getTranslations({ locale, namespace: "nav" }),
	]);
	const full = offersFullRange(assortment);
	const kind = photo ? look.kind : null;
	const warm = kind === "scene" && look.warm;
	const light = kind === "cutout";

	return (
		<section
			className="group/hero relative isolate"
			data-testid="home-hero"
			data-hero-photo={photoName ?? "none"}
		>
			<div
				className={cn(
					"relative isolate overflow-hidden group-has-[[data-vehicle-frame]]/hero:pb-12",
					light ? "bg-surface-muted text-text-primary" : "bg-scrim text-text-inverse",
				)}
			>
				{photo && kind === "scene" && (
					// A phone shows the photo as a band on top that fades into the dark ground the words
					// stand on — the car stays visible instead of disappearing behind the headline. From
					// `lg` the photo covers the whole hero and the words sit over its darker left.
					<div className="absolute inset-x-0 top-0 -z-10 h-[clamp(12rem,61vw,20rem)] sm:h-[max(21rem,45vw)] lg:inset-y-0 lg:left-auto lg:h-full lg:w-[76%] lg:max-w-[80rem] min-[106rem]:right-[calc(50%_-_53rem)] min-[106rem]:[mask-image:linear-gradient(to_right,black_91%,transparent)]">
						<Image
							src={photo.url}
							alt=""
							fill
							priority
							fetchPriority="high"
							sizes="(min-width: 1685px) 1280px, (min-width: 1024px) 76vw, 100vw"
							style={
								{
									"--hero-pos": photo.position,
									"--hero-pos-mobile": photo.mobilePosition,
								} as CSSProperties
							}
							className={cn(
								"object-cover object-[var(--hero-pos-mobile)] lg:object-[var(--hero-pos)]",
								// A touch warmer and crisper than the file: the approved hero is late light, and the
								// scenery photos from the product galleries are shot flat. Not over snow.
								warm && "brightness-[1.06] contrast-[1.05] saturate-[1.18] sepia-[0.12]",
							)}
						/>
						<div
							aria-hidden
							className="from-scrim via-scrim/80 absolute inset-0 hidden bg-linear-to-r via-[18%] to-transparent to-[54%] lg:block"
						/>
						<div
							aria-hidden="true"
							className="via-scrim/10 to-scrim absolute inset-0 bg-linear-to-b from-transparent via-55% lg:hidden"
						/>
					</div>
				)}
				{photo && kind === "cutout" && (
					// The product on its white studio ground, multiplied into the light hero so the white
					// disappears: a band above the words on a phone, the right half beside them from `lg`.
					// The blend sits on this box, not on the image: `-z-10` makes the box a stacking context
					// of its own, and an image blended inside it meets only the box's empty ground, so its
					// white stayed a white square on the live page (2026-12-06).
					<div className="absolute inset-x-0 top-0 -z-10 h-[12rem] mix-blend-multiply sm:h-[16rem] lg:inset-y-0 lg:right-0 lg:left-auto lg:h-auto lg:w-[50%]">
						<Image
							src={photo.url}
							alt=""
							fill
							priority
							fetchPriority="high"
							sizes="(min-width: 1024px) 50vw, 100vw"
							className="object-contain p-6 sm:p-8 lg:p-14"
						/>
					</div>
				)}
				{warm && (
					<>
						{/* Warm late light over the cool scenery, as the approved hero's golden hour: a copper
						    glow from the top right and a warm grade over the whole photo, both blended so they
						    tint the landscape and never shift the product's own colour. */}
						<div
							aria-hidden="true"
							className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_82%_0%,var(--color-copper-300),transparent_65%)] opacity-60 mix-blend-soft-light"
						/>
						<div
							aria-hidden="true"
							className="to-copper-200 absolute inset-0 -z-10 bg-linear-to-b from-transparent via-transparent opacity-25 mix-blend-soft-light"
						/>
					</>
				)}
				{kind === "scene" && (
					<div
						aria-hidden
						className="from-scrim/70 absolute inset-x-0 bottom-0 -z-10 hidden h-36 bg-linear-to-t to-transparent lg:block"
					/>
				)}
				<div
					className={cn(
						"max-w-page relative mx-auto flex flex-col justify-center px-4 pb-10 sm:px-6 lg:min-h-[25rem] lg:px-8 lg:py-12 xl:min-h-[27rem]",
						kind === "scene" && "pt-[clamp(11rem,54vw,18rem)] sm:pt-[max(19rem,40vw)]",
						light && "pt-48 sm:pt-64",
						!kind && "pt-10",
					)}
				>
					<div className="lg:w-[48%]">
						<p
							className={cn(
								"flex items-center gap-3 text-xs font-bold tracking-[0.16em] uppercase sm:text-[0.8125rem]",
								light ? "text-brand" : "text-copper-200",
							)}
						>
							<svg
								viewBox="0 0 46 20"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.7"
								strokeLinecap="round"
								strokeLinejoin="round"
								className="h-5 w-11 shrink-0"
								aria-hidden
							>
								<path d="M1 17h5L17 4l5 6 6-8 12 15h5M15 17l7-7m1.5-2 4.5 4 4-5" />
							</svg>
							{t("heroHeadline")}
						</p>
						<h1 className="mt-3 text-[clamp(1.7rem,8.5vw,2.875rem)] leading-[1.07] font-extrabold tracking-[-0.037em] text-balance [overflow-wrap:anywhere] sm:mt-4 lg:text-[clamp(2.625rem,4.15vw,3.75rem)]">
							{t(full ? "heroTitle" : "heroTitleRoofRacks")}
						</h1>
						<p
							className={cn(
								"mt-3 max-w-[30rem] text-[0.9375rem] leading-relaxed text-pretty sm:mt-4 sm:text-lg",
								light ? "text-text-secondary" : "text-text-inverse/90",
							)}
						>
							{t(full ? "heroLead" : "heroLeadRoofRacks")}
						</p>
						{hasCategories && (
							<a
								href="#categories"
								className={cn(
									"group mt-5 hidden min-h-11 items-center gap-3 text-sm font-semibold lg:inline-flex",
									light ? "text-brand" : "text-text-inverse",
								)}
							>
								<span className="flex size-9 items-center justify-center rounded-full border border-current/50 transition-colors group-hover:bg-current/10">
									<ArrowDown
										className="size-4 motion-safe:transition-transform motion-safe:group-hover:translate-y-0.5"
										aria-hidden
									/>
								</span>
								{nav("categories")}
							</a>
						)}
					</div>
					{kind === "scene" && productCard}
				</div>
			</div>
			{vehicle && (
				<div className="max-w-page relative mx-auto px-4 has-[[data-vehicle-frame]]:-mt-16 has-[[data-vehicle-frame]]:pb-3 sm:px-6 sm:has-[[data-vehicle-frame]]:-mt-12 sm:has-[[data-vehicle-frame]]:pb-0 lg:px-8">
					{vehicle}
				</div>
			)}
		</section>
	);
}
