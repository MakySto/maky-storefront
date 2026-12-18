import "server-only";

import { getTranslations } from "next-intl/server";
import { categoriesFor } from "@/config/categories";
import { categorySegment, categoryUrlFor } from "@/config/category-routes";
import { getLocaleFromChannel } from "@/config/locale";
import { marketHref } from "@/lib/channel-map";
import { vehicleFilterHref } from "@/lib/fitment/plp-vehicle-filter";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { vehicleShortLabel } from "@/lib/garage/label";
import { readGarage } from "@/lib/garage/state";
import { namedShelves, wordsNaming } from "./named-shelves";
import type { ShelfIndex } from "./shelf-index";
import { categorySynonyms } from "./synonyms";
import { productWordsFor, readVehicleIntent } from "./vehicle-intent";
import { readVehicleCatalog, vehicleSuggestions } from "./vehicle-names";
import { searchWords } from "./words";

const RACKS = "stresne-nosice";

/**
 * The warm shelf intentionally excludes the tens of thousands of rack bundles.
 * As on /search, lead with published vehicle pages, never a guessed SKU. Resolve a
 * saved car only for a generic rack query, never in place of a car the shopper typed.
 */
export async function rackSuggestions(channel: string, query: string, index: ShelfIndex) {
	const { language } = index;
	const nav = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "nav" });
	const shelves = categoriesFor("home").map(({ key, slug }) => ({
		slug,
		names: [nav(key), categorySegment(channel, slug), ...categorySynonyms(language, slug)],
	}));
	const named = namedShelves(query, language, shelves);
	if (named.some((slug) => slug !== RACKS)) return [];

	if (named.includes(RACKS)) {
		const rack = shelves.find(({ slug }) => slug === RACKS)!;
		const rackWords = new Set(wordsNaming(query, language, rack));
		if (searchWords(query, language).every((word) => rackWords.has(word) || index.makers.has(word))) {
			const { dataset } = await loadFitmentDataset();
			if (!dataset) return [];
			const { active } = await readGarage(dataset, language);
			const label = active && vehicleShortLabel({ ...active, year: active.stored.y });
			const href = vehicleFilterHref(marketHref(channel, categoryUrlFor(channel, RACKS)), {}, true);
			return label ? [{ label, href }] : [];
		}
	}

	const catalog = await readVehicleCatalog(channel);
	if (!catalog) return [];
	// Building the disambiguation set walks the entire shelf. Defer that work until a
	// search actually mentions a car. Product words can only discard a candidate.
	const currentYear = new Date().getFullYear();
	const candidate = readVehicleIntent(query, catalog.names, language, { currentYear });
	if (!candidate.models.length && !candidate.makeIds.length) return [];
	const intent = readVehicleIntent(query, catalog.names, language, {
		productWords: productWordsFor(index, catalog.names),
		currentYear,
	});
	return vehicleSuggestions(channel, intent, catalog.tree);
}
