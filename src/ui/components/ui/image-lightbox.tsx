"use client";

import * as React from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { X, ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/utils";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";
import { usePhotoZoom } from "@/ui/components/ui/use-photo-zoom";

export interface LightboxImage {
	/**
	 * Saleor's ProductMedia id. Optional because the thumbnail fallback is a
	 * rendition rather than a media row.
	 */
	id?: string | null;
	url: string;
	/** Only the active image uses the original. The thumbnail rail always uses `url`. */
	originalUrl?: string;
	alt?: string | null;
	/** The picture illustrates the system and is not this product: the carousel says so on it. */
	illustrative?: boolean;
}

interface ImageLightboxProps {
	images: LightboxImage[];
	productName: string;
	initialIndex: number;
	onClose: (index: number) => void;
	closeLabel: string;
	previousLabel?: string;
	nextLabel?: string;
}

/** Saleor's media id where there is one; see the note in image-carousel.tsx. */
export function imageKey(image: LightboxImage, index: number) {
	return image.id ?? `${image.url}-${index}`;
}

export function imageAlt(image: LightboxImage, productName: string, index: number) {
	const explicitAlt = image.alt?.trim();
	return explicitAlt || (index === 0 ? productName : "");
}

export function imageNavigationLabel(image: LightboxImage, productName: string, index: number) {
	return image.alt?.trim() || `${productName} – ${index + 1}`;
}

/**
 * Keep a selected thumbnail in view after an arrow key, a swipe or closing
 * the lightbox. Only move this rail: scrollIntoView would also move the page.
 */
export function useActiveThumbnail(index: number) {
	const ref = React.useRef<HTMLDivElement>(null);

	React.useLayoutEffect(() => {
		const rail = ref.current;
		const button = rail?.querySelector<HTMLButtonElement>('button[aria-current="true"]');
		if (!rail || !button) return;

		if (rail.contains(document.activeElement)) button.focus({ preventScroll: true });

		const reveal = () => {
			const viewport = rail.getBoundingClientRect();
			const thumb = button.getBoundingClientRect();
			if (thumb.left < viewport.left + 2 || thumb.right > viewport.right - 2) {
				rail.scrollBy({
					left: thumb.left - viewport.left + (thumb.width - viewport.width) / 2,
					behavior: "instant",
				});
			}
		};
		reveal();
		const resize = new ResizeObserver(reveal);
		resize.observe(rail);
		return () => resize.disconnect();
	}, [index]);

	return ref;
}

/** A short tap or a predominantly vertical touch should keep the same image. */
export function imageSwipeStep(deltaX: number, deltaY: number) {
	if (Math.abs(deltaX) < 40 || Math.abs(deltaX) < 1.5 * Math.abs(deltaY)) return 0;
	return deltaX < 0 ? 1 : -1;
}

/** How far one arrow key moves an enlarged photograph. */
const ARROW_STEPS: Record<string, [number, number]> = {
	ArrowLeft: [80, 0],
	ArrowRight: [-80, 0],
	ArrowUp: [0, 80],
	ArrowDown: [0, -80],
};

const controlClass =
	"bg-surface-card text-text-primary border-border-default hover:text-brand hover:border-brand focus-visible:ring-ring pointer-events-auto inline-flex size-11 shrink-0 items-center justify-center rounded-full border shadow-xs transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden";

export function ImageLightbox({
	images,
	productName,
	initialIndex,
	onClose,
	closeLabel,
	previousLabel = "Previous image",
	nextLabel = "Next image",
}: ImageLightboxProps) {
	const t = useTranslations("product");
	const [currentIndex, setCurrentIndex] = React.useState(initialIndex);
	const dialogRef = React.useRef<HTMLDialogElement>(null);
	const [originalShown, setOriginalShown] = React.useState(false);
	const hasMultiple = images.length > 1;
	const stageRef = React.useRef<HTMLDivElement>(null);
	const zoom = usePhotoZoom(stageRef, (deltaX, deltaY) => {
		const step = hasMultiple ? imageSwipeStep(deltaX, deltaY) : 0;
		if (step) move(step);
	});

	React.useLayoutEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		const previousBodyOverflow = document.body.style.overflow;
		const previousHtmlOverflow = document.documentElement.style.overflow;

		document.body.style.overflow = "hidden";
		document.documentElement.style.overflow = "hidden";
		dialog.showModal();

		return () => {
			dialog.close();
			document.body.style.overflow = previousBodyOverflow;
			document.documentElement.style.overflow = previousHtmlOverflow;
		};
	}, []);

	const railRef = useActiveThumbnail(currentIndex);
	const close = () => {
		// Release the native dialog's inert background before the carousel
		// restores focus to the last picture seen, possibly a different one.
		dialogRef.current?.close();
		onClose(currentIndex);
	};
	// Every photograph opens at its fitted size, whatever was done with the one before it.
	function show(index: number) {
		if (index === currentIndex) return;
		zoom.reset();
		setOriginalShown(false);
		setCurrentIndex(index);
	}
	function move(step: number) {
		show((currentIndex + step + images.length) % images.length);
	}

	function handleKeyDown(event: React.KeyboardEvent<HTMLDialogElement>) {
		if (event.altKey || event.metaKey || event.ctrlKey) return;
		if (event.key === "Tab") {
			// Keep Tab inside the viewer even at the boundary with browser chrome.
			const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([tabindex="-1"])');
			const first = buttons[0];
			const last = buttons[buttons.length - 1];
			if (event.target === (event.shiftKey ? first : last)) {
				event.preventDefault();
				(event.shiftKey ? last : first).focus();
			}
		}
		if (zoom.zoomed && event.key in ARROW_STEPS) {
			event.preventDefault();
			zoom.moveBy(...ARROW_STEPS[event.key]);
			return;
		}
		if (!hasMultiple || (event.key !== "ArrowRight" && event.key !== "ArrowLeft")) return;
		event.preventDefault();
		move(event.key === "ArrowRight" ? 1 : -1);
	}

	const image = images[currentIndex];
	const storedFile = image.originalUrl ?? image.url;
	const pictureProps = {
		alt: imageAlt(image, productName, currentIndex),
		fill: true,
		className: "object-contain",
		sizes: "(min-width: 1600px) 1600px, 100vw",
		draggable: false,
		onLoad: (event: React.SyntheticEvent<HTMLImageElement>) => zoom.noteStagePicture(event.currentTarget),
	};
	const zoomLabel = zoom.zoomed ? t("zoomOut") : t("zoomIn");

	return (
		<dialog
			ref={dialogRef}
			aria-modal="true"
			aria-label={productName}
			onCancel={(event) => {
				event.preventDefault();
				close();
			}}
			onKeyDown={handleKeyDown}
			className="bg-surface-primary text-text-primary backdrop:bg-overlay fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none border-0 p-0"
		>
			<div className="mx-auto flex h-full max-w-[1648px] flex-col gap-3 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:gap-4 sm:px-6">
				<div className="flex items-center gap-3 sm:gap-5">
					{hasMultiple && (
						<div
							className="text-brand border-border-default shrink-0 border-r pr-3 text-sm font-bold tabular-nums sm:pr-5"
							aria-live="polite"
							aria-atomic="true"
						>
							<span aria-hidden="true">
								{currentIndex + 1} / {images.length}
							</span>
							<span className="sr-only">
								{t("imageCounter", { current: currentIndex + 1, total: images.length })}
							</span>
						</div>
					)}
					<p className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug font-semibold sm:text-base">
						{productName}
					</p>
					<button
						type="button"
						onClick={() => zoom.toggle()}
						className={controlClass}
						aria-label={zoomLabel}
						title={zoomLabel}
					>
						{zoom.zoomed ? (
							<ZoomOut className="size-5" aria-hidden="true" />
						) : (
							<ZoomIn className="size-5" aria-hidden="true" />
						)}
					</button>
					<button type="button" onClick={close} className={controlClass} aria-label={closeLabel}>
						<X className="size-5" aria-hidden="true" />
					</button>
				</div>

				<div className="relative flex min-h-0 flex-1 flex-col gap-3">
					<div
						ref={stageRef}
						{...zoom.stageProps}
						data-zoomed={zoom.zoomed || undefined}
						className={cn(
							"bg-surface-card border-border-subtle relative min-h-0 flex-1 overflow-hidden rounded-sm border select-none",
							zoom.dragging ? "cursor-grabbing" : zoom.zoomed ? "cursor-grab" : "cursor-zoom-in",
						)}
					>
						<div
							style={zoom.photoStyle}
							className={cn(
								"absolute inset-0",
								!zoom.dragging && "transition-transform duration-200 ease-out motion-reduce:transition-none",
							)}
						>
							<div className={cn("absolute inset-0", originalShown && "opacity-0")}>
								<ResilientProductImage
									{...pictureProps}
									src={storedFile}
									fallback={image.originalUrl && <ResilientProductImage {...pictureProps} src={image.url} />}
									priority
								/>
							</div>
							{/* The stored file itself, straight from the image storage: only for a customer who zooms in,
							    and only when it has more to show. Until it arrives, and if it never does, the picture
							    under it is the same photograph. */}
							{zoom.originalWanted && (
								<Image
									key={storedFile}
									src={storedFile}
									alt=""
									fill
									unoptimized
									loading="eager"
									draggable={false}
									onLoad={(event) => {
										zoom.noteOriginal(event.currentTarget);
										setOriginalShown(true);
									}}
									className={cn("object-contain", !originalShown && "opacity-0")}
								/>
							)}
						</div>
						{image.illustrative && (
							<span className="bg-surface-card/95 text-text-secondary pointer-events-none absolute bottom-3 left-3 rounded-full px-3 py-1 text-xs font-medium shadow-xs">
								{t("illustrativeImage")}
							</span>
						)}
					</div>

					{hasMultiple && (
						<div className="pointer-events-none flex items-center justify-center gap-5 md:absolute md:inset-x-5 md:top-1/2 md:-translate-y-1/2 md:justify-between">
							<button
								type="button"
								className={controlClass}
								onClick={() => move(-1)}
								aria-label={previousLabel}
							>
								<ChevronLeft className="size-5" aria-hidden="true" />
							</button>
							<button type="button" className={controlClass} onClick={() => move(1)} aria-label={nextLabel}>
								<ChevronRight className="size-5" aria-hidden="true" />
							</button>
						</div>
					)}
				</div>

				{hasMultiple && (
					<div
						ref={railRef}
						className="scrollbar-hide flex max-w-full shrink-0 gap-2 self-center overflow-x-auto overscroll-x-contain p-1 sm:gap-3"
					>
						{images.map((img, index) => (
							<button
								key={imageKey(img, index)}
								type="button"
								onClick={() => show(index)}
								tabIndex={currentIndex === index ? 0 : -1}
								aria-label={imageNavigationLabel(img, productName, index)}
								aria-current={currentIndex === index ? "true" : undefined}
								className={cn(
									"bg-surface-card focus-visible:ring-ring relative h-14 w-[4.5rem] shrink-0 overflow-hidden rounded-xs border transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden sm:h-[4.5rem] sm:w-24",
									currentIndex === index
										? "border-brand ring-brand ring-1"
										: "border-border-default hover:border-brand",
								)}
							>
								<ResilientProductImage
									src={img.url}
									alt=""
									fill
									className="object-contain p-1"
									sizes="96px"
								/>
							</button>
						))}
					</div>
				)}
			</div>
		</dialog>
	);
}
