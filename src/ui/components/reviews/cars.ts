import { catalogLanguageForChannel } from "@/lib/catalog-content/language";
import { getLocaleFromChannel } from "@/config/locale";
import { intendedVehiclesFor } from "@/lib/fitment/intended-for";
import { isDemoDataset } from "@/lib/fitment/offers";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { vehicleModelLabel } from "@/lib/garage/label";
import { readGarage } from "@/lib/garage/state";
import { withinDeadline } from "@/ui/components/fitment/within-deadline";

const WAIT_MS = 800;
const NONE = { madeFor: null, mine: null } as const;

/**
 * The car a set is made for and the car the shopper has chosen, both by name, so a question can start from
 * them. Neither says that anything fits. Without the fitment data the form simply asks for less.
 */
export async function questionCars(
	channel: string,
	productId: string,
	variantId: string,
): Promise<{ readonly madeFor: string | null; readonly mine: string | null }> {
	try {
		const dataset = (await withinDeadline(loadFitmentDataset(), WAIT_MS))?.dataset;
		if (!dataset || isDemoDataset(dataset)) return NONE;
		const language = catalogLanguageForChannel(channel);
		const names = new Set(
			intendedVehiclesFor(
				dataset,
				productId,
				variantId,
				undefined,
				language,
				getLocaleFromChannel(channel),
			).map(({ name }) => name),
		);
		const { active } = await readGarage(dataset, language);
		return {
			// Made for several cars: the list on the page says which. One name here would hide the others.
			madeFor: names.size === 1 ? [...names][0]! : null,
			mine: active && !active.unresolved ? vehicleModelLabel(active) : null,
		};
	} catch (error) {
		console.error(
			"[reviews] cars for a question unavailable:",
			error instanceof Error ? error.name : "unknown",
		);
		return NONE;
	}
}
