import "server-only";

import { releasedVehicleMedia } from "@/lib/catalog-release/sync";

import {
	type VehicleKind,
	type VehicleMediaCredited,
	type VehicleMediaVariant,
	vehicleMediaCredits,
	vehicleMediaFor,
} from "./contract";

/** The shop's own address of a variant. The market is in it, so that rights which end in one market end there. */
export function vehiclePictureUrl(market: string, file: string): string {
	return `/vehicle-media/${market}/${file}`;
}

export type VehiclePicture = {
	/** Narrowest first, with the address a browser loads each one from. */
	readonly variants: readonly (Pick<VehicleMediaVariant, "width" | "height" | "format"> & {
		readonly url: string;
	})[];
	readonly alt: string;
	/** Its author is named on the market's page of authors: the page that shows the picture links there. */
	readonly credited: boolean;
};

/**
 * The approved picture of this vehicle in this market, or `null` for the text the page has without one.
 *
 * Read from memory: no request, no Saleor call and no file.
 */
export function vehiclePicture(where: {
	readonly vehicleId: string;
	readonly kind: VehicleKind;
	readonly market: string;
	readonly language: string;
}): VehiclePicture | null {
	const released = releasedVehicleMedia();
	const view = released && vehicleMediaFor(released.list, { ...where, now: released.now });
	if (!view) return null;
	return {
		alt: view.alt,
		credited: view.credit !== null,
		variants: view.variants.map(({ file, width, height, format }) => ({
			url: vehiclePictureUrl(where.market, file),
			width,
			height,
			format,
		})),
	};
}

/** The photos this market shows now whose authors it has to name (`/autori-fotiek`). */
export function creditedPictures(market: string): readonly VehicleMediaCredited[] {
	const released = releasedVehicleMedia();
	return released ? vehicleMediaCredits(released.list, { market, now: released.now }) : [];
}
