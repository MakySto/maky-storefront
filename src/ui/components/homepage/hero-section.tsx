import { type CSSProperties, type ReactNode } from "react";
import Image from "next/image";
import { getTranslations } from "next-intl/server";
import { getLocaleFromChannel } from "@/config/locale";
import type { HeroScenery } from "@/config/storefront-imagery";
import type { SceneryImage } from "@/lib/homepage/scenery";
import { offersFullRange, type MarketAssortment } from "@/lib/market-assortment";
import { cn } from "@/lib/utils";
import { HeroBenefits } from "./hero-benefits";

/**
 * The homepage hero, by market (premium redesign 2026-09; by market since 2026-12, PR 2).
 *
 * The H1 says what the market sells, the same words as the page's <title> ("Strešné nosiče, boxy a
 * nosiče bicyklov"; abroad "Dachträger für Ihr Auto"), and the slogan stands over it. Under the lead
 * the car is asked right here (`vehicle`, the `HeroVehiclePanel`): there is no second vehicle block
 * further down the page.
 *
 * What the photo shows is something the market sells (`heroSceneFor`), in one of three looks:
 *
 * - `scene` — one photograph across the whole width, the words over its darker left side and the
 *   floating card naming the product on the right (`productCard`);
 * - `cutout` — the product on its studio ground: the hero turns light and the product stands to the
 *   right of the words (on a phone above them);
 * - no photo — the dark ground alone, never a photo of something the market does not sell.
 *
 * The photo is scenery (`getScenery`), in the static shell and fetched first: it is the page's largest
 * paint. The vehicle panel is request-time and behind its own Suspense boundary, so the words never
 * wait. The text is HTML over the photo, never baked into it, and the crop is set per width.
 */
export async function HeroSection({
	channel,
	assortment,
	photo,
	photoName,
	look,
	vehicle,
	productCard,
}: {
	channel: string;
	/** What this market sells — the H1 and the lead name only that. */
	assortment: MarketAssortment;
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
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "home" });
	const full = offersFullRange(assortment);
	const kind = photo ? look.kind : null;
	const warm = kind === "scene" && look.warm;
	const light = kind === "cutout";

	return (
		<section className="relative" data-testid="home-hero" data-hero-photo={photoName ?? "none"}>
			<div
				className={cn(
					"relative isolate overflow-hidden",
					light ? "bg-surface-muted text-text-primary" : "bg-scrim text-text-inverse",
				)}
			>
				{photo && kind === "scene" && (
					// A phone shows the photo as a band on top that fades into the dark ground the words
					// stand on — the car stays visible instead of disappearing behind the headline. From
					// `lg` the photo covers the whole hero and the words sit over its darker left.
					<div className="absolute inset-x-0 top-0 -z-10 h-[15.5rem] sm:h-[22rem] lg:inset-0 lg:h-auto">
						<Image
							src={photo.url}
							alt=""
							fill
							priority
							fetchPriority="high"
							sizes="100vw"
							style={
								{ "--hero-pos": photo.position, "--hero-pos-mobile": photo.mobilePosition } as CSSProperties
							}
							className={cn(
								"object-cover object-[var(--hero-pos-mobile)] lg:object-[var(--hero-pos)]",
								// A touch warmer and crisper than the file: the approved hero is late light, and the
								// scenery photos from the product galleries are shot flat. Not over snow.
								warm && "brightness-[1.06] contrast-[1.05] saturate-[1.18] sepia-[0.12]",
							)}
						/>
						<div
							aria-hidden="true"
							className="via-scrim/25 to-scrim absolute inset-0 bg-linear-to-b from-transparent lg:hidden"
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
					<>
						{/* Darkening where the words are, on a desktop: the left, and the foot under the benefits. */}
						<div
							aria-hidden="true"
							className="from-scrim/80 via-scrim/35 absolute inset-0 -z-10 hidden bg-linear-to-r via-45% to-transparent to-75% lg:block"
						/>
						<div
							aria-hidden="true"
							className="from-scrim/75 absolute inset-x-0 bottom-0 -z-10 hidden h-40 bg-linear-to-t to-transparent lg:block"
						/>
					</>
				)}

				<div
					className={cn(
						"max-w-page relative mx-auto flex flex-col px-4 pb-10 sm:px-6 lg:px-8 lg:pt-16",
						kind === "scene" && "pt-[13.5rem] sm:pt-[19rem] lg:min-h-[37rem] lg:pb-32",
						kind === "cutout" && "pt-[12rem] sm:pt-[16rem] lg:min-h-[32rem] lg:pb-14",
						kind === null && "pt-10 sm:pt-14 lg:pb-14",
					)}
				>
					<div className="max-w-2xl">
						<p
							className={cn(
								"text-xs font-semibold tracking-[0.2em] uppercase sm:text-[0.8125rem]",
								light ? "text-text-secondary" : "text-text-inverse/85",
							)}
						>
							{t("heroHeadline")}
						</p>
						{/* The page's one H1, in the words of its <title>: what this market sells. */}
						<h1 className="mt-3 text-[2.375rem] leading-[1.04] font-bold tracking-[-0.03em] text-balance sm:text-5xl lg:text-6xl">
							{t(full ? "heroTitle" : "heroTitleRoofRacks")}
						</h1>
						<p
							className={cn(
								"mt-4 max-w-xl text-base leading-relaxed text-pretty sm:text-lg",
								light ? "text-text-secondary" : "text-text-inverse/90",
							)}
						>
							{t(full ? "heroLead" : "heroLeadRoofRacks")}
						</p>

						{vehicle && <div className="mt-7">{vehicle}</div>}
					</div>

					{kind === "scene" && productCard}
				</div>
			</div>

			{/* Over the foot of the photo on a desktop and its own light band under it on a phone; under a
			    light hero the band that closes it at every width. */}
			<HeroBenefits channel={channel} variant={kind === "scene" ? "hero" : "band"} />
		</section>
	);
}
