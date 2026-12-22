import { type CSSProperties, type ReactNode } from "react";
import Image from "next/image";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { Breadcrumbs, type BreadcrumbItem } from "@/ui/components/breadcrumbs";
import type { SceneryImage } from "@/lib/homepage/scenery";
import { cn } from "@/lib/utils";

interface CategoryHeroProps {
	title: string;
	description?: string | null;
	/** The compact cover of a vehicle page: one line of title and a lower box, because the choice under it is the page. */
	slim?: boolean;
	/** Copy under the title that is more than plain text (links), in the description's place. */
	lead?: ReactNode;
	/** Said once under the copy, by the compact cover: a vehicle page's note about its neighbour generation. */
	note?: ReactNode;
	/** The small capitals over the title — the category's line, or its parent's name. */
	eyebrow?: string | null;
	/** The category's scenery photo (its own, or its parent's), or none. */
	photo?: SceneryImage | null;
	/** The picture of the one vehicle the page is about, in the slim cover, where the drawing is otherwise. */
	picture?: ReactNode;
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

/** Decorative imagery is always separate from the page title and CMS text. */
function Scenery({ photo, sizes }: { photo: SceneryImage; sizes: string }) {
	return (
		<Image
			src={photo.url}
			alt=""
			fill
			priority
			fetchPriority="high"
			sizes={sizes}
			style={{ "--banner-pos": photo.position, "--banner-pos-mobile": photo.mobilePosition } as CSSProperties}
			className="object-cover object-[var(--banner-pos-mobile)] sm:object-[var(--banner-pos)]"
		/>
	);
}

/** Copper contours at the edge of the photograph, kept out of the text column. */
function Contours() {
	return (
		<svg
			aria-hidden
			viewBox="0 0 220 260"
			preserveAspectRatio="none"
			fill="none"
			stroke="currentColor"
			className="text-copper-400/30 pointer-events-none absolute inset-y-0 right-[40%] hidden h-full w-[19%] sm:block"
		>
			{Array.from({ length: 14 }, (_, i) => (
				<path
					key={i}
					vectorEffect="non-scaling-stroke"
					strokeWidth="0.8"
					transform={`translate(${i * 8},${-i * 2})`}
					d="M-12 340C28 271 37 281 72 209S77 132 115 101S129 42 122 -16"
				/>
			))}
		</svg>
	);
}

/** Category listings reserve their own clear, uncropped space for the copy, even
 * with a long translation, expanded advice or an especially bright CMS image. */
function CategoryCover({
	title,
	description,
	slim,
	lead,
	note,
	photo,
	picture,
	eyebrow,
	breadcrumbs,
	disclosure,
	benefits,
}: CategoryHeroProps) {
	return (
		<section className="max-w-page mx-auto px-4 pt-3 sm:px-6 sm:pt-5 lg:px-8">
			<div
				className={cn(
					"border-border-default bg-surface-card relative isolate overflow-hidden rounded-lg border sm:grid",
					slim ? "sm:grid-cols-[72%_28%]" : "sm:grid-cols-[53%_47%]",
				)}
			>
				{photo ? (
					<>
						<Contours />
						<div className="relative h-[clamp(6.5rem,29vw,10rem)] overflow-hidden sm:col-start-2 sm:row-start-1 sm:h-auto sm:[border-top-left-radius:24%_100%]">
							<Scenery photo={photo} sizes="(min-width: 1408px) 632px, (min-width: 640px) 46vw, 100vw" />
						</div>
					</>
				) : picture ? (
					// Out of the flow on a wide screen: the copy alone sets how tall the cover is.
					<div className="bg-surface-muted relative h-[clamp(6.5rem,29vw,10rem)] overflow-hidden sm:col-start-2 sm:row-start-1 sm:h-auto">
						<div className="absolute inset-0">{picture}</div>
					</div>
				) : (
					<div
						aria-hidden
						className={cn(
							"art-mountains bg-copper-500/45 absolute right-4 bottom-0 -z-10 hidden h-full sm:block",
							slim ? "w-[26%]" : "w-[43%]",
						)}
					/>
				)}
				<div
					className={cn(
						"relative flex min-w-0 flex-col justify-center px-4 py-4 sm:col-start-1 sm:row-start-1 sm:px-6 sm:py-5 lg:px-9 lg:py-6 xl:px-10",
						!slim && "sm:min-h-48 lg:min-h-56",
					)}
				>
					{breadcrumbs.length > 0 ? (
						<div className="mb-1.5 flex items-center gap-1">
							{breadcrumbs.length === 2 && (
								<ChevronLeft className="text-brand size-4 shrink-0 sm:hidden" aria-hidden />
							)}
							<Breadcrumbs items={breadcrumbs} className="min-w-0 max-sm:[&_li:last-child]:sr-only" />
						</div>
					) : eyebrow ? (
						<p className="text-brand mb-1.5 flex items-center gap-2 text-[0.6875rem] leading-snug font-bold tracking-[0.15em] uppercase lg:mb-2 lg:gap-3 lg:text-xs">
							<svg
								viewBox="0 0 44 20"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.7"
								strokeLinecap="round"
								strokeLinejoin="round"
								className="h-4 w-9 shrink-0 lg:h-5 lg:w-11"
								aria-hidden
							>
								<path d="m1 18 10-11 5 5 8-10 9 11 3-3 7 8M11 18l5-6m4-5 4 2 3-3m3 12 3-5" />
								<circle cx="7" cy="4" r="2" fill="currentColor" stroke="none" />
							</svg>
							{eyebrow}
						</p>
					) : null}
					<h1
						className={cn(
							"text-category-heading text-[clamp(1.75rem,8vw,2rem)] leading-[1.07] font-extrabold tracking-[-0.045em] text-balance wrap-anywhere",
							slim ? "sm:text-[clamp(1.75rem,3vw,2.5rem)]" : "sm:text-[clamp(2rem,3.8vw,3.25rem)]",
						)}
						data-catalogue="category"
					>
						{slim ? <WholeNames text={title} /> : title}
					</h1>
					{description && (
						<div
							className={cn(
								"text-text-secondary mt-2 text-sm leading-relaxed wrap-anywhere lg:mt-3 lg:text-base",
								slim ? "max-w-2xl text-pretty" : "max-w-xl",
							)}
						>
							{disclosure ? (
								<CategoryLead description={description} disclosure={disclosure} />
							) : (
								<p>{description}</p>
							)}
						</div>
					)}
					{lead && <div className="text-text-secondary mt-2 max-w-2xl lg:mt-3">{lead}</div>}
					{note}
					{benefits}
				</div>
			</div>
		</section>
	);
}

export function CategoryHero(props: CategoryHeroProps) {
	if (props.compact) return <CategoryCover {...props} />;
	const { title, description, eyebrow, photo, breadcrumbs, benefits } = props;

	return (
		<section className="bg-scrim text-text-inverse relative isolate overflow-hidden">
			{photo ? (
				<>
					<div className="absolute inset-0 -z-10">
						<Scenery photo={photo} sizes="100vw" />
					</div>
					<div
						aria-hidden
						className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_85%_0%,var(--color-copper-300),transparent_65%)] opacity-55 mix-blend-soft-light"
					/>
					<div
						aria-hidden
						className="from-scrim/90 via-scrim/50 to-scrim/10 sm:from-scrim/85 sm:via-scrim/40 absolute inset-0 -z-10 bg-linear-to-t sm:bg-linear-to-r sm:via-45% sm:to-transparent sm:to-80%"
					/>
					<div
						aria-hidden
						className="from-scrim/70 absolute inset-x-0 bottom-0 -z-10 hidden h-32 bg-linear-to-t to-transparent lg:block"
					/>
				</>
			) : (
				<>
					<div
						aria-hidden
						className="from-forest-950 via-scrim to-scrim absolute inset-0 -z-10 bg-linear-to-br"
					/>
					<div
						aria-hidden
						className="art-mountains bg-copper-400/25 sm:bg-copper-400/35 pointer-events-none absolute -right-12 bottom-0 -z-10 h-24 w-[65%] sm:right-4 sm:h-[85%] sm:w-[36rem] sm:max-w-[60%] lg:right-10"
					/>
				</>
			)}
			<div
				className={cn(
					"max-w-page mx-auto flex flex-col justify-end px-4 pt-14 pb-7 sm:px-6 sm:pb-9 lg:px-8",
					photo
						? "min-h-[16rem] sm:min-h-[19rem] lg:min-h-[25rem] lg:pt-12 lg:pb-8"
						: "min-h-[13rem] lg:min-h-[19rem] lg:pb-8",
				)}
			>
				{breadcrumbs.length > 0 && (
					<div className="mb-4">
						<Breadcrumbs items={breadcrumbs} tone="onImage" />
					</div>
				)}
				{eyebrow && (
					<p className="text-text-inverse/90 mb-3 flex items-center gap-3 text-xs font-bold tracking-[0.16em] uppercase before:h-0.5 before:w-8 before:bg-current sm:text-[0.8125rem]">
						{eyebrow}
					</p>
				)}
				<h1 className="max-w-3xl text-[2.25rem] leading-[1.08] font-extrabold tracking-[-0.035em] text-balance break-words sm:text-5xl lg:text-[4.25rem]">
					{title}
				</h1>
				{description && (
					<div className="text-text-inverse/90 mt-4 max-w-xl text-sm leading-relaxed text-pretty sm:text-base lg:text-lg">
						<p className="line-clamp-3">{description}</p>
					</div>
				)}
				{benefits}
			</div>
		</section>
	);
}

/** A heading that does not break inside "Mercedes-Benz". A longer compound may: it has to fit a phone. */
function WholeNames({ text }: { text: string }) {
	return text.split(/(\S+-\S+)/).map((part, index) =>
		index % 2 && part.length <= 14 ? (
			<span key={index} className="whitespace-nowrap">
				{part}
			</span>
		) : (
			part
		),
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
				<summary className="text-brand -mb-2 inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-semibold underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden">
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
