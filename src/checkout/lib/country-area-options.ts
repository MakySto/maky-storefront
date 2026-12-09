import { COUNTRY_AREA_NAMES } from "./consts/country-area-names";

/** One province as Saleor offers it: `raw` is its code ("BC", "B"), `verbose` one of its names. */
export type CountryAreaChoice = { raw?: unknown; verbose?: unknown };

function languageOf(locale: string | null | undefined): string {
	return (locale ?? "").split(/[-_]/)[0]?.toLowerCase() ?? "";
}

function namesByCode(choices: ReadonlyArray<CountryAreaChoice>): Map<string, string[]> {
	const byCode = new Map<string, string[]>();
	for (const { raw, verbose } of choices) {
		if (typeof raw !== "string" || !raw) continue;
		const names = byCode.get(raw) ?? [];
		if (typeof verbose === "string" && verbose && !names.includes(verbose)) names.push(verbose);
		byCode.set(raw, names);
	}
	return byCode;
}

/** Of Saleor's names for one code, the one in the shop's language, else the one in the country's own language. */
function pickName(
	countryCode: string,
	code: string,
	names: ReadonlyArray<string>,
	locale?: string | null,
): string {
	const table = COUNTRY_AREA_NAMES[countryCode.toUpperCase()];
	if (table) {
		for (const language of [languageOf(locale), table.default]) {
			const name = table.names[language]?.[code];
			if (name && names.includes(name)) return name;
		}
	}
	return names[0] ?? code;
}

/**
 * The province list as the customer sees it: one entry per code, in Saleor's order.
 *
 * Saleor (google-i18n-address) lists a province once for every name it has, so Canada offered "British Columbia" and
 * "Colombie-Britannique" and Spain "Alicante" and "Alacant", each pair with the same code. The value sent back is
 * always Saleor's code; only the label is chosen (`consts/country-area-names.ts`).
 */
export function countryAreaOptions(
	countryCode: string | null | undefined,
	choices: ReadonlyArray<CountryAreaChoice> | null | undefined,
	locale?: string | null,
): Array<{ value: string; label: string }> {
	return [...namesByCode(choices ?? []).entries()].map(([code, names]) => ({
		value: code,
		label: pickName(countryCode ?? "", code, names, locale),
	}));
}

/** The name of one province, for a message: the same name the list shows. Null when Saleor does not know it. */
export function countryAreaName(
	countryCode: string | null | undefined,
	choices: ReadonlyArray<CountryAreaChoice> | null | undefined,
	area: string,
	locale?: string | null,
): string | null {
	const wanted = area.trim().toLowerCase();
	if (!wanted) return null;
	for (const [code, names] of namesByCode(choices ?? [])) {
		if (code.toLowerCase() === wanted || names.some((name) => name.toLowerCase() === wanted)) {
			return pickName(countryCode ?? "", code, names, locale);
		}
	}
	return null;
}
