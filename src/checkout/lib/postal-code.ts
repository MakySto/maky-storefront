/**
 * Postal codes as customers really type them, put into the shape Saleor's address rules (google-i18n-address)
 * accept. Saleor refuses a code that is right but written another usual way: "976-71" in Slovakia, "00001" in
 * Poland, "D-10115" in Germany, "V6B-1A1" in Canada, a code with two spaces. Each of those is a real address,
 * and none may block a customer. Only the way of writing is changed here, never a digit or a letter: a code that
 * is really wrong stays wrong and Saleor still refuses it.
 */

/** Country prefixes written in front of a postal code ("D-10115", "SK-976 71"), by the country they belong to. */
const COUNTRY_PREFIXES: Record<string, readonly string[]> = {
	AT: ["AT", "A"],
	CZ: ["CZ", "CS"],
	DE: ["DE", "D"],
	ES: ["ES", "E"],
	FR: ["FR", "F"],
	HU: ["HU", "H"],
	IT: ["IT", "I"],
	PL: ["PL"],
	RO: ["RO"],
	SK: ["SK"],
};

/** Every dash a keyboard or a copied text can give ("–", "—", "‐"), read as the plain one. */
const DASHES = /[‐-―−﹘﹣－]/g;

function withoutCountryPrefix(code: string, country: string): string {
	const prefixes = COUNTRY_PREFIXES[country];
	if (!prefixes) return code;
	for (const prefix of prefixes) {
		const match = new RegExp(`^${prefix}[\\s.-]*(?=\\d)`).exec(code);
		if (match) return code.slice(match[0].length);
	}
	return code;
}

/** The postal code of an address in the shape Saleor accepts for its country; an empty value stays as it is. */
export function normalizePostalCode(raw: string, countryCode: string | null | undefined): string {
	const country = (countryCode ?? "").toUpperCase();
	let code = raw.replace(DASHES, "-").replace(/\s+/g, " ").trim().toUpperCase();
	if (!code) return code;
	code = withoutCountryPrefix(code, country);

	let match: RegExpExecArray | null;
	switch (country) {
		case "SK":
		case "CZ":
			// "976 71" and "97671" are both accepted; "976-71" is not.
			if ((match = /^(\d{3})[ -](\d{2})$/.exec(code))) return `${match[1]} ${match[2]}`;
			return code;
		case "PL":
			// Polish codes are written "00-001"; Saleor refuses "00001" and "00 001".
			if ((match = /^(\d{2})[ -]?(\d{3})$/.exec(code))) return `${match[1]}-${match[2]}`;
			return code;
		case "DE":
		case "IT":
		case "ES":
			if ((match = /^(\d{2})[ -](\d{3})$/.exec(code))) return `${match[1]}${match[2]}`;
			return code;
		case "FR":
			if ((match = /^(\d{2})-(\d{3})$/.exec(code))) return `${match[1]}${match[2]}`;
			return code;
		case "RO":
			if ((match = /^(\d{3})[ -](\d{3})$/.exec(code))) return `${match[1]}${match[2]}`;
			return code;
		case "US":
			// ZIP+4 typed without its dash ("100011234").
			if ((match = /^(\d{5})[ -]?(\d{4})$/.exec(code))) return `${match[1]}-${match[2]}`;
			return code;
		case "CA":
			// "V6B1A1", "V6B-1A1", "V6B  1A1" → "V6B 1A1".
			if ((match = /^([A-Z]\d[A-Z])[ -]?(\d[A-Z]\d)$/.exec(code))) return `${match[1]} ${match[2]}`;
			return code;
		default:
			return code;
	}
}

/**
 * Why Saleor refused a postal code, read from the rules of the address's own province or state. Saleor's rules for
 * Canada, the USA, Italy and Spain also tie the code to the province ("V…" is British Columbia, "H…" Québec), so a
 * code in the right format is refused when it belongs to another province than the one chosen. The customer must
 * then hear that, not that the format is wrong.
 *
 * `matchers` are Saleor's `postalCodeMatchers` for the country and the province: the first is the country's format,
 * any further one the province's prefix. `examples` are Saleor's `postalCodeExamples`.
 *
 * The example is always one the customer could type in the chosen province, or none. Saleor's examples are the
 * country's (Québec's "H3Z 2Y7" first) unless the province has its own, and most provinces of Italy and Spain and
 * nine of Canada's thirteen have none: showing the country's first one there is exactly the misleading hint this
 * replaces ("enter it as H3Z 2Y7" in British Columbia).
 */
export function explainPostalCodeRefusal(
	postalCode: string | null | undefined,
	rules: { matchers?: readonly string[] | null; examples?: readonly string[] | null },
): { kind: "wrongArea" | "format"; example: string | null } {
	const matchers = (rules.matchers ?? []).flatMap((pattern) => {
		try {
			// Saleor tests them with Python's `re.match`, which anchors the whole pattern at the start. A state's
			// pattern is an alternation ("^3[23]|34[1-9]" is Florida): unanchored, JavaScript would find "34…" inside
			// "12345" and call a New York code a Florida one.
			return [new RegExp(`^(?:${pattern})`)];
		} catch {
			return [];
		}
	});
	const examples = rules.examples ?? [];
	const example = examples.find((candidate) => matchers.every((matcher) => matcher.test(candidate))) ?? null;
	const code = (postalCode ?? "").trim();
	const [countryFormat, ...areaPrefixes] = matchers;
	if (code && countryFormat?.test(code) && areaPrefixes.length && !areaPrefixes.every((m) => m.test(code))) {
		return { kind: "wrongArea", example };
	}
	return { kind: "format", example };
}
