/**
 * TEMPORARY (PR #201, 20. 12. 2026): the kit numbers N21036 / N21274 and the ten sentences below are
 * hard-coded here only until CFM corrects the short text (seoDescription) at the source. Once the source
 * no longer says "fixed points" for these 165 Nordrive T-slot sets, this file, its test and the call in
 * the product page can be removed; a changed seoDescription from CFM needs no cache action or other
 * change here, because the function then returns the text unchanged.
 *
 * The short line under the H1 is also used as search copy. Some older Nordrive
 * summaries still say "fixed points" after the fitting instructions were updated.
 * Only adjust this display copy when the localized compatibility list AND specs
 * agree. C036 also fits a fixed-point vehicle, so the kit alone is insufficient.
 * Keep using the original catalogue fields for metadata and structured data.
 */
const mounting: Readonly<Record<string, readonly [string, string]>> = {
	sk: ["do fixačných bodov", "do T-drážky v streche"],
	cs: ["do fixačních bodů", "do T-drážky ve střeše"],
	de: ["an Fixpunkten", "in der T-Nut im Fahrzeugdach"],
	en: ["onto fixed points", "in the T-slot on the vehicle roof"],
	es: ["en los puntos de fijación", "en la ranura en T del techo"],
	fr: ["sur les points de fixation", "dans la rainure en T du toit"],
	hu: ["a rögzítési pontokhoz", "a tető T-hornyába"],
	it: ["nei punti fissi", "nella scanalatura a T del tetto"],
	pl: ["do stałych punktów mocowania", "w rowku T na dachu"],
	ro: ["în punctele fixe de prindere", "în canalul în T de pe plafon"],
};

export function productSubtitle(
	product: { name: string; seoDescription?: string | null },
	locale: string,
	blocks: readonly { html: string }[] = [],
): string | null {
	const text = product.seoDescription?.trim();
	if (!text || text === product.name.trim()) return null;
	if (!/\bNordrive\b/i.test(product.name)) return text;

	const pair = mounting[locale.split("-")[0]];
	if (!pair) return text;
	const [old, current] = pair;
	if (text.split(old).length !== 2 || text.includes(current)) return text;
	if (blocks.some(({ html }) => html.includes(old))) return text;
	const compatible = blocks.some(({ html }) => html.includes(`</strong> ${current}</li>`));
	const specified = blocks.some(
		({ html }) =>
			html.includes(`</strong> · ${current}</li>`) && /<\/strong> · N21(?:036|274)<\/li>/.test(html),
	);
	return compatible && specified ? text.replace(old, current) : text;
}
