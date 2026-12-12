/**
 * The facts a listing card prints about a roof-rack set, from CFM's own facets and, on the Kargo shelf, from the
 * product's own Saleor attributes (`withAttributeSpecs`). Never from its name or its text.
 *
 * One function for every surface that lists sets — the vehicle page, the configurator and the
 * category shelf — so the same set says the same four things everywhere. Pure and free of
 * `server-only`: server components, client components and tests all call it.
 *
 * ## What it refuses to do
 *
 *   - **No default.** A facet the export does not carry yields no row. A missing load rating is
 *     not "0 kg" and a missing material is not "steel": absence is silence, never a value.
 *   - **No raw tokens.** The export's enumerations (`wing`, `tubular`, `alu` …) are English words
 *     for the shop's own data, not copy. A value this module has no word for yields no row, so a
 *     German page cannot print "wing" as a fact about the bar.
 *   - **Load is the bar's, not the car's.** `maxLoadKg` is what the set's own parts carry (the
 *     minimum over its components, withheld unless every component states one). It says nothing
 *     about what a given roof allows, and the label is "Traglast" for the set, not "allowed load".
 *
 * Four rows at most. The order is the order a shopper compares bars in: what they are made of, what
 * shape the bar is, how long it is, what the bars carry. The load comes last and is called what it
 * is — the bars' rating, not the roof's limit — so it cannot be read as permission.
 */

import type { ListingSpec } from "@/ui/components/listing/listing-specs";
import { BARS_SPEC_KEY } from "@/ui/components/listing/listing-specs";

export type SpecKey = "material" | "shape" | "length" | "load" | "colour";

export type SpecRow = { key: SpecKey; label: string; value: string };

/** A translator for the `configurator` namespace, from either `getTranslations` or `useTranslations`. */
export type SpecTranslator = (key: string, values?: Record<string, string | number>) => string;

/** The export's enumeration → the `configurator` message that words it. */
const SHAPE_KEY: Record<string, string> = {
	aero: "facetAero",
	aerodynamic: "facetAerodynamic",
	wing: "facetWing",
	square: "facetSquare",
	tubular: "facetTubular",
};

const MATERIAL_KEY: Record<string, string> = {
	aluminium: "facetAluminium",
	steel: "facetSteel",
};

const COLOUR_KEY: Record<string, string> = {
	black: "facetColourBlack",
	silver: "facetColourSilver",
	alu: "facetColourAlu",
};

/** How many rows a card gets. More turns a card into a datasheet; the product page has the rest. */
export const MAX_SPEC_ROWS = 4;

/**
 * The comparable value of each fact a listing may filter a car's sets by, by the same rules `offerSpecs`
 * prints them: a value with no word in the vocabulary, a length or load that is not a positive number, is
 * absent. The values are the export's own tokens (`aluminium`, `aero`) and numbers as strings; the words a
 * shopper reads come from `offerSpecs`, never from these.
 */
export function specFilterValues(
	facets: Readonly<Record<string, string | number | boolean>> | null | undefined,
): Partial<Record<SpecKey, string>> {
	if (!facets) return {};
	const values: Partial<Record<SpecKey, string>> = {};
	if (typeof facets.barMaterial === "string" && MATERIAL_KEY[facets.barMaterial]) {
		values.material = facets.barMaterial;
	}
	if (typeof facets.barShape === "string" && SHAPE_KEY[facets.barShape]) values.shape = facets.barShape;
	if (typeof facets.barColour === "string" && COLOUR_KEY[facets.barColour]) values.colour = facets.barColour;
	if (
		typeof facets.barLengthCm === "number" &&
		Number.isFinite(facets.barLengthCm) &&
		facets.barLengthCm > 0
	) {
		values.length = String(facets.barLengthCm);
	}
	if (typeof facets.maxLoadKg === "number" && Number.isFinite(facets.maxLoadKg) && facets.maxLoadKg > 0) {
		values.load = String(facets.maxLoadKg);
	}
	return values;
}

/** The `configurator` message that names each fact, as a card row and as a filter's heading. */
const SPEC_TITLE_KEY: Record<SpecKey, string> = {
	material: "propertyBarMaterial",
	shape: "propertyBarShape",
	length: "propertyBarLength",
	load: "propertyBarLoad",
	colour: "propertyColour",
};

/** What a filter over this fact is called: the card row's own label. */
export function specTitle(key: SpecKey, t: SpecTranslator): string {
	return t(SPEC_TITLE_KEY[key]);
}

/**
 * A value from `specFilterValues`, in the words a card prints it in; `null` for a token this module has no word
 * for (which `specFilterValues` never hands out).
 */
export function specValueLabel(key: SpecKey, value: string, t: SpecTranslator): string | null {
	switch (key) {
		case "material":
			return MATERIAL_KEY[value] ? t(MATERIAL_KEY[value]!) : null;
		case "shape":
			return SHAPE_KEY[value] ? t(SHAPE_KEY[value]!) : null;
		case "colour":
			return COLOUR_KEY[value] ? t(COLOUR_KEY[value]!) : null;
		case "length":
			return `${value} cm`;
		case "load":
			return `${value} kg`;
	}
}

export function offerSpecs(
	facets: Readonly<Record<string, string | number | boolean>> | null | undefined,
	t: SpecTranslator,
	options: { max?: number } = {},
): SpecRow[] {
	if (!facets) return [];
	const rows: SpecRow[] = [];

	if (typeof facets.barMaterial === "string" && MATERIAL_KEY[facets.barMaterial]) {
		rows.push({
			key: "material",
			label: t("propertyBarMaterial"),
			value: t(MATERIAL_KEY[facets.barMaterial]!),
		});
	}
	if (typeof facets.barShape === "string" && SHAPE_KEY[facets.barShape]) {
		rows.push({ key: "shape", label: t("propertyBarShape"), value: t(SHAPE_KEY[facets.barShape]!) });
	}
	if (
		typeof facets.barLengthCm === "number" &&
		Number.isFinite(facets.barLengthCm) &&
		facets.barLengthCm > 0
	) {
		rows.push({ key: "length", label: t("propertyBarLength"), value: `${facets.barLengthCm} cm` });
	}
	// A load rating is a safety number: positive and finite, or it is not printed. It is the BARS'
	// rating and the label says so; what the roof allows is another limit, on another line.
	if (typeof facets.maxLoadKg === "number" && Number.isFinite(facets.maxLoadKg) && facets.maxLoadKg > 0) {
		rows.push({ key: "load", label: t("propertyBarLoad"), value: `${facets.maxLoadKg} kg` });
	}
	// Last, and only when the four above leave room: the colour is already in most names.
	if (typeof facets.barColour === "string" && COLOUR_KEY[facets.barColour]) {
		rows.push({ key: "colour", label: t("propertyColour"), value: t(COLOUR_KEY[facets.barColour]!) });
	}

	return rows.slice(0, options.max ?? MAX_SPEC_ROWS);
}

/**
 * The attribute row that already says what a facet row would say again, so the two are never both printed:
 * the card's own attributes (CFM writes them to Saleor for every product) win over the export's facets.
 */
const SAID_BY_ATTRIBUTE: Readonly<Record<SpecKey, string | undefined>> = {
	material: "cfm:attribute:material",
	shape: undefined,
	length: BARS_SPEC_KEY,
	load: "cfm:attribute:max_load",
	colour: undefined,
};

/**
 * No load row on the Kargo shelf, from either source. CFM writes no `max_load` attribute for a Kargo product, and
 * the export's `maxLoadKg` (50 kg) is the rating of the fitting kit's parts, not of the basket or of the bars: a
 * "Nosnosť 50 kg" beside a basket would be read as what the basket carries (CFM, 2026-11-02).
 */
const NO_LOAD_ROW = new Set<string>(["load", "cfm:attribute:max_load"]);

/**
 * A product's own attribute rows first, then the export's facet rows for what the attributes do not say.
 *
 * For a shelf whose products CFM describes through Saleor attributes (the Nordrive Kargo baskets and bars carry
 * their size, bars and material there, and a set's facets carry little or nothing of it). One source per fact: a
 * facet row whose fact an attribute row already states is dropped, never printed beside it with another value.
 * Never a load row (see `NO_LOAD_ROW`). Four rows at most.
 */
export function withAttributeSpecs(
	facetRows: readonly SpecRow[],
	attributeRows: readonly ListingSpec[],
	max: number = MAX_SPEC_ROWS,
): ListingSpec[] {
	const own = attributeRows.filter((row) => !NO_LOAD_ROW.has(row.key));
	const said = new Set(own.map((row) => row.key));
	const rest = facetRows.filter((row) => {
		if (NO_LOAD_ROW.has(row.key)) return false;
		const covering = SAID_BY_ATTRIBUTE[row.key];
		return !(covering && said.has(covering));
	});
	return [...own, ...rest].slice(0, max);
}

/** The `configurator` messages that word what a set contains. */
const INCLUDES_KEY: Record<string, string> = {
	bars: "includesBars",
	feet: "includesFeet",
	"fitting-kit": "includesFittingKit",
};

/**
 * What CFM documents the set to contain, in words ("priečniky, pätky, montážny kit"), or null.
 *
 * Absent `completeSet` in the export means the contents are UNKNOWN (a single documented component
 * does not evidence what is in the box), so null here is "we do not say", never "nothing else".
 */
export function describeIncludes(
	includes: readonly string[] | null | undefined,
	t: SpecTranslator,
): string | null {
	const words = (includes ?? [])
		.map((part) => (INCLUDES_KEY[part] ? t(INCLUDES_KEY[part]!) : null))
		.filter(Boolean);
	return words.length > 0 ? words.join(", ") : null;
}

/**
 * "Complete set" is the claim that what is in the box is enough to mount the bars on the car, and
 * the badge is worn only where the documentation says so part by part: the bars, the feet AND the
 * vehicle-specific fitting kit are all named in `completeSet.includes`.
 *
 * No rule about how roof-rack systems are packed is assumed here. Whether a kit comes with its feet
 * differs from one system to the next (Nordrive's Evos RA kit is sold with them; a fixpoint system
 * needs no kit at all), so "bars plus a kit" is not read as complete and "bars plus feet" is not
 * read as incomplete. A set documented any other way prints what is documented ("Obsahuje: …") and
 * wears no badge; absence of the badge is silence, never a claim that anything is missing. When CFM
 * documents a complete set in another shape, the shape is added here from the export, not guessed.
 */
export function isCompleteSet(includes: readonly string[] | null | undefined): boolean {
	return Boolean(includes?.includes("bars") && includes.includes("feet") && includes.includes("fitting-kit"));
}
