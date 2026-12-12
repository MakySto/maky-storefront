import { specFilterValues, type SpecKey } from "./offer-specs";

/**
 * The parameter filters of a roof-rack listing narrowed to a car: material, bar shape, colour, bar length and
 * the bars' load rating, from CFM's export (`facets`), over the car's own sets.
 *
 * ## The rule that keeps a set from disappearing for want of a fact
 *
 * A filter is offered only when EVERY set in the car's list states that fact, and they do not all state the
 * same value (a filter with one value narrows nothing). So choosing "hliník" can never hide a set merely
 * because the export does not say what it is made of: if one set is silent about its material, there is no
 * material filter for that car at all. For a BMW Rad 5 G30 the Nordrive sets state material and shape and
 * the Menabo sets do not, so that car gets colour and length and nothing else.
 *
 * The caller decides which sets are in the list: the ones this channel sells on this shelf, and none from the
 * van shelf, whose cards take their facts from Saleor and whose `maxLoadKg` is the fitting kit's rating.
 *
 * A value in the URL that is not one of the offered values is ignored rather than obeyed: an old link must
 * not turn a car's list into an empty one.
 */

export const SPEC_FILTER_ORDER: readonly SpecKey[] = ["material", "shape", "colour", "length", "load"];

/** The URL parameter of each filter: the key itself, the same word in every market. */
export const SPEC_FILTER_PARAMS: readonly SpecKey[] = SPEC_FILTER_ORDER;

export interface SpecFilterOption {
	readonly value: string;
	/** Sets with this value among those the OTHER chosen filters leave. */
	readonly count: number;
	readonly selected: boolean;
}

export interface SpecFilter {
	readonly key: SpecKey;
	readonly options: readonly SpecFilterOption[];
}

export interface SpecFilterResult {
	readonly filters: readonly SpecFilter[];
	/** The sets every chosen filter keeps; all of `ids` when none is chosen. */
	readonly matching: readonly string[];
	/** At least one filter is chosen. */
	readonly active: boolean;
}

type Facts = Readonly<Record<string, string | number | boolean>> | null | undefined;
type Params = Record<string, string | string[] | undefined>;

const NUMERIC: ReadonlySet<SpecKey> = new Set(["length", "load"]);

function paramOf(searchParams: Params, key: SpecKey): string | null {
	const raw = searchParams[key];
	const value = Array.isArray(raw) ? raw[0] : raw;
	return value && value.trim() ? value.trim() : null;
}

export function vehicleSpecFilters(
	ids: readonly string[],
	factsOf: (id: string) => Facts,
	searchParams: Params,
): SpecFilterResult {
	const unique = [...new Set(ids)];
	const values = new Map(unique.map((id) => [id, specFilterValues(factsOf(id))]));

	const offered = SPEC_FILTER_ORDER.filter((key) => {
		if (unique.length < 2) return false;
		const seen = new Set<string>();
		for (const id of unique) {
			const value = values.get(id)?.[key];
			if (value === undefined) return false;
			seen.add(value);
		}
		return seen.size > 1;
	});

	const chosen = new Map<SpecKey, string>();
	for (const key of offered) {
		const value = paramOf(searchParams, key);
		if (value !== null && unique.some((id) => values.get(id)?.[key] === value)) chosen.set(key, value);
	}

	const keeps = (id: string, except: SpecKey | null): boolean => {
		for (const [key, value] of chosen) {
			if (key !== except && values.get(id)?.[key] !== value) return false;
		}
		return true;
	};

	const filters = offered.map((key): SpecFilter => {
		const counts = new Map<string, number>();
		for (const id of unique) {
			const value = values.get(id)?.[key];
			if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + (keeps(id, key) ? 1 : 0));
		}
		const options = [...counts.entries()]
			.map(([value, count]) => ({ value, count, selected: chosen.get(key) === value }))
			.sort((a, b) =>
				NUMERIC.has(key)
					? Number(a.value) - Number(b.value)
					: b.count - a.count || a.value.localeCompare(b.value),
			);
		return { key, options };
	});

	return {
		filters,
		matching: unique.filter((id) => keeps(id, null)),
		active: chosen.size > 0,
	};
}
