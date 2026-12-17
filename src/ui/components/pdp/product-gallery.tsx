"use client";

import { ImageCarousel, type ImageCarouselImage } from "@/ui/components/ui/image-carousel";

interface ProductGalleryProps {
	images: ImageCarouselImage[];
	productName: string;
}

/**
 * Product Gallery with mobile swipe support.
 *
 * Features:
 * - Horizontal swipe on mobile (Embla Carousel)
 * - Arrow navigation on desktop
 * - Synchronized thumbnail strip on every screen
 * - First image has priority for LCP optimization
 * - Lightbox loads the active photograph from its original on demand
 */
export function ProductGallery({ images, productName }: ProductGalleryProps) {
	return (
		<ImageCarousel
			images={images}
			productName={productName}
			showArrows={true}
			showDots={false}
			showThumbnails={true}
			// A wide canvas on tablets keeps the price within reach on the one-column layout.
			aspectClassName="aspect-[3/2] sm:aspect-video lg:aspect-[4/3]"
		/>
	);
}
