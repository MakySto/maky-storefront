"use client";

import { useCallback, useState, type ReactNode } from "react";

import type { VehiclePicture } from "@/lib/vehicle-media/released";
import { cn } from "@/lib/utils";

const srcSet = (variants: VehiclePicture["variants"], format: "avif" | "webp") =>
	variants
		.filter((variant) => variant.format === format)
		.map(({ url, width }) => `${url} ${width}w`)
		.join(", ");

/**
 * An approved picture of a vehicle, always beside its name and years and never instead of them.
 *
 * Not `next/image`: the optimizer would keep its own copy of a picture whose rights can end. The place is held from
 * the start, so nothing on the page moves when the file arrives, and shows `fallback`, or stays quietly empty, when
 * it does not: a page saved before a withdrawal still names a file that is no longer handed out. In a place of
 * another shape than its own 3:2 the car is shown whole, never cropped, and its soft edges leave no line where the
 * picture's background meets the place's.
 */
export function VehiclePhoto({
	picture,
	sizes,
	loading = "lazy",
	className,
	fallback = null,
}: {
	picture: VehiclePicture;
	sizes: string;
	loading?: "lazy" | "eager";
	className?: string;
	/** What the page shows in this place when there is no picture. */
	fallback?: ReactNode;
}) {
	const [failed, setFailed] = useState(false);
	// An error from before hydration fires no event React could hear; the element still knows.
	const check = useCallback((image: HTMLImageElement | null) => {
		if (image?.complete && image.naturalWidth === 0) setFailed(true);
	}, []);
	const widest = picture.variants.filter((variant) => variant.format === "webp").at(-1);
	if (!widest) return fallback;
	const avif = srcSet(picture.variants, "avif");
	return (
		<span
			className={cn(
				"[container-type:size] flex aspect-3/2 items-center justify-center overflow-hidden rounded-md",
				className,
			)}
		>
			{failed ? (
				fallback
			) : (
				<picture>
					{avif ? <source type="image/avif" srcSet={avif} sizes={sizes} /> : null}
					<img
						ref={check}
						src={widest.url}
						srcSet={srcSet(picture.variants, "webp")}
						sizes={sizes}
						width={widest.width}
						height={widest.height}
						alt={picture.alt}
						loading={loading}
						decoding="async"
						onError={() => setFailed(true)}
						className="aspect-3/2 h-auto w-[min(100cqw,150cqh)] mask-y-from-94% mask-x-from-94% object-contain"
					/>
				</picture>
			)}
		</span>
	);
}
