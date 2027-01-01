import type { ImageLoaderProps } from "next/image";

/**
 * Saleor's gallery rendition is 1024 px on its longer side. That is enough for every phone (the frame takes at
 * most some 1200 device pixels and a product photograph rarely fills it) and for an ordinary desktop screen. It is
 * short only where the browser picks the widest candidate: a fine (Retina) screen from about 620 CSS px up.
 */
const RENDITION_SERVES_UP_TO = 1200;

const optimized = (src: string, { width, quality }: ImageLoaderProps) =>
	`/_next/image?url=${encodeURIComponent(src)}&w=${width}&q=${quality || 75}`;

/**
 * `next/image` loader for a gallery photograph: the widest candidate is made from the stored file, every smaller
 * one from the 1024 px rendition as before. Measured 2027-01-01 as AVIF: a 1400 px photograph goes from 9 to
 * 15 KB, a 3000 px one of bicycles from 44 to 119 KB, and only on the screens that show the difference.
 */
export function galleryPhotoLoader(storedFile: string) {
	return (asked: ImageLoaderProps) =>
		optimized(asked.width > RENDITION_SERVES_UP_TO ? storedFile : asked.src, asked);
}
