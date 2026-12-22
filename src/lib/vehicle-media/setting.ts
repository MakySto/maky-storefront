/**
 * The one switch of the vehicle pictures: `MAKY_VEHICLE_MEDIA=on`, read by the server at call time.
 *
 * Anything else is off, and off is the shop as it is without the feature: the list is not downloaded, pages are
 * text, and a picture's address answers 404. Turning it off takes a restart and nothing else.
 */
export function vehicleMediaEnabled(): boolean {
	return process.env.MAKY_VEHICLE_MEDIA?.trim().toLowerCase() === "on";
}
