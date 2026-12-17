/** Only the catalogue's spaced en dash introduces a description. Keep hyphenated models intact. */
export function catalogueTitle(name: string) {
	const separator = name.indexOf(" – ");
	if (separator <= 0 || !name.slice(separator + 3).trim()) return { lead: name, detail: null };
	return { lead: name.slice(0, separator), detail: name.slice(separator + 3) };
}
