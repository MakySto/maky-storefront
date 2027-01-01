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

/** The same picture without the files a small place can never use, so that a list of cars does not carry them. */
export function narrowPicture(picture: VehiclePicture, width: number): VehiclePicture {
	const variants = picture.variants.filter((variant) => variant.width <= width);
	return variants.some(({ format }) => format === "webp") ? { ...picture, variants } : picture;
}

/** The photo of one car for a place of a few centimetres, or `null` for the sign that stands there without one. */
export function smallGenerationPicture(
	vehicleId: string,
	{ market, language }: { readonly market: string; readonly language: string | null },
): VehiclePicture | null {
	const picture = language && vehiclePicture({ vehicleId, kind: "generation", market, language });
	return picture ? narrowPicture(picture, 320) : null;
}

/**
 * A model is shown by the newest of its generations that has a photo. The photo stays that generation's: this is for
 * the places that name the whole model and ask for the car, never for one that says which car it is.
 */
export function newestPicture<
	T extends { readonly productionYearFrom: number; readonly productionYearTo: number | null },
>(generations: readonly T[], pictureOf: (generation: T) => VehiclePicture | null): VehiclePicture | null {
	const end = ({ productionYearTo }: T) => productionYearTo ?? Infinity;
	const newestFirst = [...generations].sort(
		(a, b) => b.productionYearFrom - a.productionYearFrom || (end(b) > end(a) ? 1 : end(b) < end(a) ? -1 : 0),
	);
	for (const generation of newestFirst) {
		const picture = pictureOf(generation);
		if (picture) return picture;
	}
	return null;
}

/** The photos this market shows now whose authors it has to name (`/autori-fotiek`). */
export function creditedPictures(market: string): readonly VehicleMediaCredited[] {
	const released = releasedVehicleMedia();
	return released ? vehicleMediaCredits(released.list, { market, now: released.now }) : [];
}
