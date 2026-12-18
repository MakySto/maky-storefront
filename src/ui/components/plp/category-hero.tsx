import { type CSSProperties, type ReactNode } from "react";
import Image from "next/image";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { Breadcrumbs, type BreadcrumbItem } from "@/ui/components/breadcrumbs";
import type { SceneryImage } from "@/lib/homepage/scenery";
import { cn } from "@/lib/utils";

interface CategoryHeroProps {
	title: string;
	description?: string | null;
	/** The small capitals over the title — the category's line, or its parent's name. */
	eyebrow?: string | null;
	/** The category's scenery photo (its own, or its parent's), or none. */
	photo?: SceneryImage | null;
	breadcrumbs: BreadcrumbItem[];
	/** The shop's promises along the banner's foot, on a desktop (`HeroBenefits variant="banner"`). */
	benefits?: ReactNode;
	/**
	 * A lower banner with a smaller title, for a category listing: the shopper came for the products, and the shop's
	 * promises close the page in their band instead (owner, 2026-12-12). The other listings keep the full banner.
	 */
	compact?: boolean;
	disclosure?: { more: string; less: string };
}

/**
 * The head of a listing: a photographic banner in the homepage hero's manner — eyebrow, a large
 * title, the category's own words and, on a desktop, the shop's four promises along its foot —
 * lower than the hero, so the products stay near (premium redesign, second pass 2026-09-24).
 *
 * The photo is scenery — the category's own entry in `storefront-imagery.ts`, its parent's for
 * a sub-category, or the owner's banner from Payload once published — graded a touch warmer,
 * with the words as HTML over its darker left. Without a photo it is the same banner in dark
 * graphite with the mountain line drawn along its right edge, never a product cut-out blown up
 * behind the text.
 *
 * On a phone it is a compact band with the words at its foot.
 */
export function CategoryHero({
	title,
	description,
	eyebrow,
	photo,
	breadcrumbs,
	benefits,
	compact = false,
	disclosure,
}: CategoryHeroProps) {
	return (
		<section className="bg-scrim text-text-inverse relative isolate overflow-hidden">
			{photo ? (
				<>
					<div
						className={cn(
							"absolute inset-0 -z-10",
							compact && "max-sm:right-[-18%] max-sm:left-[18%] sm:left-[34%] lg:left-[45%] xl:left-[48%]",
						)}
					>
						<Image
							src={photo.url}
							alt=""
							fill
							priority
							fetchPriority="high"
							sizes={
								compact
									? "(min-width: 1280px) 52vw, (min-width: 1024px) 55vw, (min-width: 640px) 66vw, 100vw"
									: "100vw"
							}
							style={
								{
									"--banner-pos": photo.position,
									"--banner-pos-mobile": photo.mobilePosition,
								} as CSSProperties
							}
							className="object-cover object-[var(--banner-pos-mobile)] sm:object-[var(--banner-pos)]"
						/>
					</div>
					<div
						aria-hidden="true"
						className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_85%_0%,var(--color-copper-300),transparent_65%)] opacity-55 mix-blend-soft-light"
					/>
					<div
						aria-hidden="true"
						className={cn(
							"absolute inset-0 -z-10 bg-linear-to-t sm:bg-linear-to-r",
							compact
								? "from-forest-950 via-forest-950/75 sm:via-forest-950/80 via-45% to-transparent sm:from-35% sm:via-49% sm:to-77% lg:from-46% lg:via-54% lg:to-71% xl:from-49%"
								: "from-scrim/90 via-scrim/50 to-scrim/10 sm:from-scrim/85 sm:via-scrim/40 sm:via-45% sm:to-transparent sm:to-80%",
						)}
					/>
					<div
						aria-hidden="true"
						className={cn(
							"from-scrim/70 absolute inset-x-0 bottom-0 -z-10 hidden h-32 bg-linear-to-t to-transparent",
							!compact && "lg:block",
						)}
					/>
				</>
			) : (
				<>
					<div
						aria-hidden="true"
						className="from-forest-950 via-scrim to-scrim absolute inset-0 -z-10 bg-linear-to-br"
					/>
					<div
						aria-hidden="true"
						className="art-mountains bg-copper-400/25 sm:bg-copper-400/35 pointer-events-none absolute -right-12 bottom-0 -z-10 h-24 w-[65%] sm:right-4 sm:h-[85%] sm:w-[36rem] sm:max-w-[60%] lg:right-10"
					/>
				</>
			)}
			{compact && (
				<div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
					<div className="from-forest-900 via-forest-950/80 sm:from-forest-900/80 absolute inset-0 bg-linear-to-r from-20% via-40% to-transparent sm:from-0% sm:via-transparent sm:to-65%" />
					{photo && (
						<div className="art-mountains bg-copper-300/30 absolute bottom-0 left-[29%] hidden h-[70%] w-[34%] lg:block" />
					)}
				</div>
			)}
			<div
				className={cn(
					"max-w-page mx-auto flex flex-col justify-end px-4 sm:px-6 lg:px-8",
					compact ? "py-4 sm:py-5 lg:py-6" : "pt-14 pb-7 sm:pb-9",
					compact
						? "min-h-40 justify-center lg:min-h-[13.5rem]"
						: photo
							? "min-h-[16rem] sm:min-h-[19rem] lg:min-h-[25rem] lg:pt-12 lg:pb-8"
							: "min-h-[13rem] lg:min-h-[19rem] lg:pb-8",
				)}
			>
				{breadcrumbs.length > 0 && (
					<div className={compact ? "mb-2 flex items-center gap-1 sm:mb-3" : "mb-4"}>
						{compact && breadcrumbs.length === 2 && (
							<ChevronLeft className="size-4 shrink-0 sm:hidden" aria-hidden />
						)}
						<Breadcrumbs
							items={breadcrumbs}
							tone="onImage"
							className={
								compact ? "[&_a]:text-text-inverse min-w-0 max-sm:[&_li:last-child]:sr-only" : undefined
							}
						/>
					</div>
				)}
				{eyebrow && (
					<p
						className={cn(
							"flex items-center gap-3 text-xs font-bold tracking-[0.16em] uppercase before:h-0.5 before:w-8 before:shrink-0 before:bg-current sm:text-[0.8125rem]",
							compact ? "text-copper-200 mb-2 sm:max-w-[52%]" : "text-text-inverse/90 mb-3",
						)}
					>
						{eyebrow}
					</p>
				)}
				<h1
					className={cn(
						"max-w-3xl font-extrabold tracking-[-0.035em] text-balance break-words",
						compact
							? "text-[2rem] sm:w-[57%] sm:text-4xl lg:text-[2.75rem] xl:text-5xl"
							: "text-[2.25rem] sm:text-5xl lg:text-[4.25rem]",
						"leading-[1.08]",
					)}
				>
					{title}
				</h1>
				{description && (
					<div
						className={cn(
							"text-text-inverse/90 max-w-xl text-pretty",
							compact
								? "mt-2 text-[0.9375rem] leading-relaxed sm:w-[53%] lg:text-base"
								: "mt-4 text-sm leading-relaxed sm:text-base lg:text-lg",
						)}
					>
						{compact && disclosure ? (
							<CategoryLead description={description} disclosure={disclosure} />
						) : (
							<p className="line-clamp-3">{description}</p>
						)}
					</div>
				)}
				{benefits}
			</div>
		</section>
	);
}

/** Keep the opening sentence intact; the remaining advice is readable without JavaScript. */
function CategoryLead({
	description,
	disclosure,
}: {
	description: string;
	disclosure: { more: string; less: string };
}) {
	const end = description.search(/[.!?]\s+(?=\p{Lu})/u);
	if (end < 0 || !description.slice(end + 1).trim()) return <p>{description}</p>;
	return (
		<>
			<p>{description.slice(0, end + 1)}</p>
			<details className="group/lead">
				<summary className="text-copper-100 inline-flex min-h-10 cursor-pointer list-none items-center gap-1.5 text-sm font-semibold underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden">
					<span className="group-open/lead:hidden">{disclosure.more}</span>
					<span className="hidden group-open/lead:inline">{disclosure.less}</span>
					<ChevronDown
						className="size-4 group-open/lead:rotate-180 motion-safe:transition-transform"
						aria-hidden
					/>
				</summary>
				<p className="mt-1">{description.slice(end + 1).trimStart()}</p>
			</details>
		</>
	);
}
