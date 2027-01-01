import { Car } from "lucide-react";

import type { VehiclePicture } from "@/lib/vehicle-media/released";
import { VehiclePhoto } from "@/ui/components/catalog/vehicle-photo";
import { cn } from "@/lib/utils";

/**
 * A car's photo small beside its name, where a list or a card says which car it is. The place keeps its size with
 * and without the photo, so names under each other start at the same point. The width comes from the caller.
 */
export function VehicleThumb({
	picture,
	sizes,
	loading,
	className,
}: {
	picture: VehiclePicture | null;
	sizes: string;
	loading?: "lazy" | "eager";
	className: string;
}) {
	const sign = <Car className="text-text-tertiary size-5" aria-hidden="true" />;
	return (
		<span
			className={cn(
				"bg-surface-muted flex aspect-3/2 shrink-0 items-center justify-center overflow-hidden rounded-md",
				className,
			)}
		>
			{picture ? (
				<VehiclePhoto
					picture={picture}
					sizes={sizes}
					loading={loading}
					className="aspect-auto h-full w-full rounded-none"
					fallback={sign}
				/>
			) : (
				sign
			)}
		</span>
	);
}
