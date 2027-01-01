"use client";

import * as React from "react";
import { Images, Maximize2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { galleryPhotoLoader } from "@/lib/gallery-photo-loader";
import { cn } from "@/lib/utils";
import {
	Carousel,
	CarouselContent,
	CarouselItem,
	CarouselPrevious,
	CarouselNext,
	CarouselDots,
	useCarousel,
	type CarouselApi,
} from "@/ui/components/ui/carousel";
import {
	ImageLightbox,
	imageAlt,
	imageKey,
	imageNavigationLabel,
	useActiveThumbnail,
	type LightboxImage,
} from "@/ui/components/ui/image-lightbox";
import { ImageCarouselEmpty } from "@/ui/components/ui/image-carousel-empty";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";

export type { LightboxImage as ImageCarouselImage };

// The frame is the screen less 34 px. 90vw rather than that exact number: a phone 430 or 440 px wide then takes
// the 1200 px candidate, as the smaller ones do, not the 1920 px one for the last 1.5 %.
const PREVIEW_SIZES = "(min-width: 1440px) 700px, (min-width: 1024px) 55vw, 90vw";
// Match the rail below (5/8/6/8 columns), including gaps and the thumbnail inset.
// The preview and lightbox keep their own full-size candidates.
const THUMBNAIL_SIZES =
	"(min-width: 1440px) 82px, (min-width: 1280px) 6.75vw, (min-width: 1024px) 9vw, (min-width: 640px) calc(12.5vw - 12px), calc(20vw - 16px)";

interface ImageCarouselProps {
	images: LightboxImage[];
	productName: string;
	showArrows?: boolean;
	showDots?: boolean;
	showThumbnails?: boolean;
	onIndexChange?: (index: number) => void;
	className?: string;
	/**
	 * Aspect ratio of the media canvas. A square canvas wastes a lot of vertical
	 * space on this catalogue — roof boxes, bars and carriers are all wide — and
	 * on the PDP that pushed the gallery column far past the bottom of the
	 * purchase summary beside it.
	 */
	aspectClassName?: string;
}

export function ImageCarousel(props: ImageCarouselProps) {
	// A new photo set starts with a fresh Embla instance and thumbnail selection.
	const signature = props.images.map((image) => image.url).join("|");
	return <PhotoCarousel key={signature} {...props} />;
}

/** One photograph on the canvas. Where the stored file cannot be had, the rendition stands in at every width. */
function PreviewPhoto({
	image,
	alt,
	sizes,
	first,
}: {
	image: LightboxImage;
	alt: string;
	sizes: string;
	first: boolean;
}) {
	const props = {
		src: image.url,
		alt,
		fill: true,
		className: cn("object-contain", first && "mix-blend-multiply"),
		// Full width until the PDP splits at lg; ~696px at max-w-page.
		sizes,
		priority: first,
		// `priority` only emits the preload link and drops `loading="lazy"` — in Next 16 it does NOT imply a
		// priority hint, so the request still started at Chrome priority Low behind the fonts and the JS chunks.
		// next/image threads `fetchPriority` into both ReactDOM.preload() and the <img>, so this one prop covers
		// the preload and the element.
		fetchPriority: first ? ("high" as const) : undefined,
	};
	if (!image.originalUrl) return <ResilientProductImage {...props} />;
	return (
		<ResilientProductImage
			{...props}
			loader={galleryPhotoLoader(image.originalUrl)}
			fallback={<ResilientProductImage {...props} />}
		/>
	);
}

function PhotoCarousel({
	images,
	productName,
	showArrows = true,
	showDots = true,
	showThumbnails = true,
	onIndexChange,
	className,
	aspectClassName = "aspect-square",
}: ImageCarouselProps) {
	const [api, setApi] = React.useState<CarouselApi>();
	const [selectedIndex, setSelectedIndex] = React.useState(0);
	const railRef = useActiveThumbnail(selectedIndex);
	const [browsing, setBrowsing] = React.useState(false);
	const revealGallery = () => setBrowsing(true);
	const [lightboxOpen, setLightboxOpen] = React.useState(false);

	const tCommon = useTranslations("common");
	const tProduct = useTranslations("product");

	React.useEffect(() => {
		if (!api) return;

		const onSelect = () => {
			const index = api.selectedScrollSnap();
			// A keyboard user on the main photo should keep focus on the visible slide.
			const slides = api.slideNodes();
			if (slides.some((slide) => slide.contains(document.activeElement))) {
				slides[index]?.querySelector("button")?.focus({ preventScroll: true });
			}
			setSelectedIndex(index);
			onIndexChange?.(index);
		};

		api.on("select", onSelect);
		onSelect();
		return () => {
			api.off("select", onSelect);
		};
	}, [api, onIndexChange]);

	const scrollToImage = React.useCallback((index: number) => api?.scrollTo(index), [api]);

	const closeLightbox = (index: number) => {
		setLightboxOpen(false);
		// Return to the last picture seen, even after browsing inside the lightbox.
		api?.scrollTo(index, true);
		api?.slideNodes()[index]?.querySelector("button")?.focus({ preventScroll: true });
	};

	// Browsers eagerly fetch several offscreen slides even with native lazy loading.
	// Reuse existing thumbnail candidates until the slide is within one swipe, including wraparound.
	function photoSizes(index: number) {
		const distance = Math.abs(index - selectedIndex);
		return !showThumbnails || index === 0 || distance <= 1 || distance === images.length - 1
			? PREVIEW_SIZES
			: THUMBNAIL_SIZES;
	}

	// Empty state (after all hooks)
	if (!images.length) {
		return <ImageCarouselEmpty />;
	}

	return (
		<>
			<div
				className={cn("flex min-w-0 flex-col gap-2 sm:gap-3", className)}
				onPointerDownCapture={revealGallery}
				onFocusCapture={revealGallery}
				onKeyDownCapture={revealGallery}
			>
				{/* Main carousel */}
				<Carousel
					setApi={setApi}
					opts={{ align: "start", loop: images.length > 1 }}
					className="group w-full"
					aria-label={productName}
				>
					<div className="border-border-default bg-surface-card relative w-full overflow-hidden rounded-md border sm:rounded-lg">
						<CarouselContent className="ml-0">
							{images.map((image, index) => (
								<CarouselItem key={`img-${imageKey(image, index)}`} className="pl-0">
									<button
										type="button"
										className={cn(
											"focus-visible:ring-ring from-surface-card via-surface-card to-surface-muted relative flex w-full cursor-zoom-in items-center justify-center bg-radial-[at_45%_34%] focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset",
											aspectClassName,
										)}
										onClick={() => setLightboxOpen(true)}
										tabIndex={index === selectedIndex ? 0 : -1}
										aria-haspopup="dialog"
										aria-label={imageNavigationLabel(image, productName, index)}
									>
										{/* Every slide keeps its photograph and its alt text in the HTML, for search engines.
										    A distant slide asks for the rail's own candidate, and past the rail's first
										    screen it stays lazy, so it adds no download on arrival. */}
										<PreviewPhoto
											image={image}
											alt={imageAlt(image, productName, index)}
											sizes={photoSizes(index)}
											first={index === 0}
										/>
									</button>
								</CarouselItem>
							))}
						</CarouselContent>

						{/* This hint is part of the full-size image button's hit area. */}
						<div className="bg-surface-card/95 border-border-subtle text-text-primary pointer-events-none absolute top-3 right-3 flex size-9 items-center justify-center rounded-full border shadow-sm sm:top-4 sm:right-4 sm:size-11">
							<Maximize2 className="size-4 sm:size-[1.125rem]" strokeWidth={1.8} aria-hidden />
						</div>

						{/* A picture of the system on a vehicle says it is an illustration, on the picture. */}
						{images[selectedIndex]?.illustrative && (
							<div className="bg-surface-card/90 text-text-secondary pointer-events-none absolute bottom-3 left-3 max-w-[60%] rounded-full px-3 py-1 text-xs font-medium shadow-xs backdrop-blur-sm">
								{tProduct("illustrativeImage")}
							</div>
						)}

						{/* Where you are in the gallery: "3 / 8", always visible, bottom right. */}
						{images.length > 1 && (
							<div
								className="bg-surface-card/95 text-text-primary border-border-subtle pointer-events-none absolute right-3 bottom-3 flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums shadow-sm sm:right-4 sm:bottom-4 sm:gap-2 sm:px-3 sm:py-1.5 sm:text-[0.8125rem]"
								aria-live="polite"
							>
								<Images className="size-3.5 sm:size-4" aria-hidden />
								<span aria-hidden="true">
									{selectedIndex + 1} <span className="text-text-tertiary mx-0.5">/</span> {images.length}
								</span>
								<span className="sr-only">
									{tProduct("imageCounter", { current: selectedIndex + 1, total: images.length })}
								</span>
							</div>
						)}

						{/* Arrows */}
						{showArrows && images.length > 1 && (
							<>
								{/* Always there on a desktop, as in the approved design — a pointer user should not
								    have to discover them by hovering. */}
								<CarouselPrevious
									aria-label={tCommon("back")}
									variant="ghost"
									className={cn(
										"border-border-default bg-surface-card/95 text-text-primary hover:bg-surface-card hover:border-brand hover:text-brand left-4 hidden size-11 border shadow-sm transition-colors md:flex [&_svg]:size-5",
										"disabled:opacity-0",
									)}
								/>
								<CarouselNext
									aria-label={tCommon("next")}
									variant="ghost"
									className={cn(
										"border-border-default bg-surface-card/95 text-text-primary hover:bg-surface-card hover:border-brand hover:text-brand right-4 hidden size-11 border shadow-sm transition-colors md:flex [&_svg]:size-5",
										"disabled:opacity-0",
									)}
								/>
							</>
						)}
					</div>

					{/* Mobile dots */}
					{/* Dots only while they can be told apart; past eight the "3 / 18" counter says it. */}
					{showDots && images.length > 1 && images.length <= 8 && (
						<CarouselDots
							className="mt-2 md:hidden"
							labelFor={(index) => imageNavigationLabel(images[index], productName, index)}
						/>
					)}
				</Carousel>

				{/* Thumbnails */}
				{showThumbnails && images.length > 1 && (
					<div
						ref={railRef}
						onScroll={revealGallery}
						onKeyDown={(event) => {
							if (event.altKey || event.ctrlKey || event.metaKey) return;
							if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
								event.preventDefault();
								if (event.key === "ArrowRight") api?.scrollNext();
								else api?.scrollPrev();
							}
						}}
						className="scrollbar-hide grid snap-x snap-mandatory auto-cols-[calc((100%_-_2rem)/5)] grid-flow-col gap-2 overflow-x-auto overscroll-x-contain sm:auto-cols-[calc((100%_-_4.375rem)/8)] sm:gap-2.5 lg:auto-cols-[calc((100%_-_3.125rem)/6)] xl:auto-cols-[calc((100%_-_4.375rem)/8)]"
					>
						{images.map((image, index) => (
							<button
								type="button"
								key={`thumb-${imageKey(image, index)}`}
								onClick={() => scrollToImage(index)}
								tabIndex={selectedIndex === index ? 0 : -1}
								aria-label={imageNavigationLabel(image, productName, index)}
								aria-current={selectedIndex === index ? "true" : undefined}
								className={cn(
									"bg-surface-card relative flex aspect-square min-h-11 w-full snap-start items-center justify-center overflow-hidden rounded-xs border transition-colors sm:rounded-sm",
									"focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset",
									selectedIndex === index
										? "border-brand ring-brand ring-1 ring-inset"
										: "border-border-default hover:border-brand/60",
								)}
							>
								{/* At most eight columns are visible; keep one more ready for scrolling. */}
								{(browsing || index < 9 || selectedIndex === index) && (
									<ResilientProductImage
										src={image.url}
										alt=""
										fill
										className="rounded-xs object-contain p-0.5 sm:rounded-sm"
										sizes={THUMBNAIL_SIZES}
									/>
								)}
							</button>
						))}
					</div>
				)}
			</div>

			{/* Lightbox */}
			{lightboxOpen && (
				<ImageLightbox
					images={images}
					productName={productName}
					initialIndex={selectedIndex}
					onClose={closeLightbox}
					closeLabel={tCommon("close")}
					previousLabel={tCommon("back")}
					nextLabel={tCommon("next")}
				/>
			)}
		</>
	);
}

export { useCarousel };
