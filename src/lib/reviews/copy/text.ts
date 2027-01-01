/** Texts are plain data, so a server component can hand them to a client one. These two fill them in. */

export interface Forms {
	readonly one: string;
	/** Slovak: 2 to 4. */
	readonly few: string;
	readonly many: string;
}

export const filled = (template: string, values: Readonly<Record<string, string | number>>): string =>
	template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));

/** "1 hodnotenie", "3 hodnotenia", "28 hodnotení". */
export function counted(forms: Forms, count: number, locale: string): string {
	const rule = new Intl.PluralRules(locale).select(count);
	const form = rule === "one" ? forms.one : rule === "few" ? forms.few : forms.many;
	return filled(form, { count: count.toLocaleString(locale) });
}
