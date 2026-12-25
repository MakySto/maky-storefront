/**
 * TEMPORARY (PR #201, 20. 12. 2026): the kit numbers N21036 / N21274 and the ten sentences below are
 * hard-coded here only until CFM corrects the short text (seoDescription) at the source. Once the source
 * no longer says "fixed points" for these 165 Nordrive T-slot sets, remove the Nordrive rule and its
 * tests. The Thule rule has its own lifecycle. Neither rule updates the product record.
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

// Use the reviewed CFM introduction only while the title and the old summary
// contradict each other. Do not select either roof type on the customer's behalf.
// These are checks on the approved sentences, never fallback copy. If the
// wording in the source changes, the original subtitle is used again.
type ThuleCopy = {
	raised: string;
	stale: string;
	l200?: string;
	flush?: string;
	raisedFlush?: string;
	pilot: string;
	capacity: string;
};

const thuleCopy: Readonly<Record<string, ThuleCopy>> = {
	sk: {
		raised: "Klasické lyžiny",
		stale: "kompletná súprava s upevnením na integrované lyžiny",
		l200: "Len pre štvordverové Mitsubishi L200 Double Cab. Pred kúpou si nechajte v Thule potvrdiť vhodnosť kitu 186003 pre váš ročník a profil lyžín.",
		flush: "Návod Thule vyžaduje integrované lyžiny.",
		raisedFlush: "Návod Thule vyžaduje zvýšené integrované lyžiny.",
		pilot: "Návod Thule uvádza pozdĺžne lyžiny na Honde Pilot štvrtej generácie.",
		capacity: "Maximálna nosnosť celej zostavy je {n} kg.",
	},
	cs: {
		raised: "Klasické podélníky",
		stale: "kompletní sada s upevněním na integrované podélníky",
		l200: "Pouze pro čtyřdveřové Mitsubishi L200 Double Cab. Před nákupem si u Thule ověřte vhodnost kitu 186003 pro váš ročník a profil podélníků.",
		flush: "Návod Thule vyžaduje integrované podélníky.",
		raisedFlush: "Návod Thule vyžaduje zvýšené integrované podélníky.",
		pilot: "Návod Thule uvádí podélníky na voze Honda Pilot čtvrté generace.",
		capacity: "Maximální nosnost celé sestavy je {n} kg.",
	},
	de: {
		raised: "Offene Dachreling",
		stale: "Komplettset mit Befestigung an integrierter Dachreling",
		l200: "Nur für den viertürigen Mitsubishi L200 Double Cab. Lassen Sie vor dem Kauf von Thule bestätigen, dass das Kit 186003 zum Baujahr und zum Relingprofil Ihres Fahrzeugs passt.",
		flush: "Die Thule-Anleitung setzt eine integrierte Dachreling voraus.",
		raisedFlush: "Die Thule-Anleitung setzt eine erhöhte integrierte Dachreling voraus.",
		pilot: "Die Thule-Anleitung nennt eine Dachreling am Honda Pilot der vierten Generation.",
		capacity: "Das gesamte System darf mit maximal {n} kg belastet werden.",
	},
	en: {
		raised: "Raised rails",
		stale: "complete kit with mounting onto flush rails",
		pilot: "The Thule instructions specify roof rails on the fourth-generation Honda Pilot.",
		capacity: "The maximum load for the complete system is {n} kg.",
	},
	es: {
		raised: "Raíles elevados",
		stale: "kit completo con fijación en los raíles integrados",
		l200: "Solo para el Mitsubishi L200 Double Cab de cuatro puertas. Antes de comprar, confirma con Thule que el kit 186003 es compatible con el año de tu vehículo y el perfil de los raíles.",
		flush: "Las instrucciones de Thule exigen raíles integrados.",
		raisedFlush: "Las instrucciones de Thule exigen raíles integrados elevados.",
		pilot: "Las instrucciones de Thule indican raíles longitudinales en el Honda Pilot de cuarta generación.",
		capacity: "La carga máxima del conjunto es de {n} kg.",
	},
	fr: {
		raised: "Barres longitudinales surélevées",
		stale: "kit complet avec fixation sur les barres longitudinales intégrées",
		l200: "Uniquement pour le Mitsubishi L200 Double Cab à quatre portes. Avant tout achat, demandez à Thule de confirmer la compatibilité du kit 186003 avec le millésime de votre véhicule et le profil de ses barres longitudinales.",
		flush: "La notice Thule exige des barres longitudinales intégrées.",
		raisedFlush: "La notice Thule exige des barres longitudinales intégrées surélevées.",
		pilot: "La notice Thule indique des barres longitudinales sur le Honda Pilot de quatrième génération.",
		capacity: "La charge maximale de l’ensemble est de {n} kg.",
	},
	hu: {
		raised: "Nyitott tetőkorlát",
		stale: "komplett szett az integrált tetőkorlátra rögzítéssel",
		l200: "Kizárólag a négyajtós Mitsubishi L200 Double Cab modellhez. Vásárlás előtt kérjen megerősítést a Thulétól, hogy a 186003 készlet megfelel-e az autó évjáratának és a tetősín profiljának.",
		flush: "A Thule útmutatója integrált tetőkorlátot ír elő.",
		raisedFlush: "A Thule útmutatója megemelt integrált tetőkorlátot ír elő.",
		pilot: "A Thule útmutatója a negyedik generációs Honda Pilot hosszanti tetőkorlátját jelöli meg.",
		capacity: "A teljes rendszer legfeljebb {n} kg-mal terhelhető.",
	},
	it: {
		raised: "Mancorrenti rialzati",
		stale: "kit completo con fissaggio sui mancorrenti integrati",
		l200: "Solo per Mitsubishi L200 Double Cab a quattro porte. Prima di acquistare, chiedi a Thule di confermare che il kit 186003 sia adatto all’anno del veicolo e al profilo dei mancorrenti.",
		flush: "Le istruzioni Thule richiedono mancorrenti integrati.",
		raisedFlush: "Le istruzioni Thule richiedono mancorrenti integrati rialzati.",
		pilot: "Le istruzioni Thule indicano i mancorrenti sul modello Honda Pilot di quarta generazione.",
		capacity: "La portata massima del sistema completo è di {n} kg.",
	},
	pl: {
		raised: "Relingi dachowe otwarte",
		stale: "kompletny zestaw z mocowaniem na relingi dachowe zintegrowane",
		l200: "Tylko do czterodrzwiowego Mitsubishi L200 Double Cab. Przed zakupem potwierdź w Thule, czy zestaw 186003 pasuje do rocznika samochodu i profilu relingów.",
		flush: "Instrukcja Thule wymaga relingów zintegrowanych.",
		raisedFlush: "Instrukcja Thule wymaga podwyższonych relingów zintegrowanych.",
		pilot: "Instrukcja Thule wskazuje relingi dachowe w Hondzie Pilot czwartej generacji.",
		capacity: "Maksymalna nośność całego zestawu wynosi {n} kg.",
	},
	ro: {
		raised: "Bare longitudinale înălțate",
		stale: "set complet cu fixare pe bare longitudinale integrate",
		l200: "Doar pentru Mitsubishi L200 Double Cab cu patru uși. Înainte de cumpărare, cereți companiei Thule să confirme compatibilitatea kitului 186003 cu anul vehiculului și profilul barelor longitudinale.",
		flush: "Instrucțiunile Thule cer bare longitudinale integrate.",
		raisedFlush: "Instrucțiunile Thule cer bare longitudinale integrate înălțate.",
		pilot: "Instrucțiunile Thule indică bare longitudinale pe Honda Pilot din generația a patra.",
		capacity: "Sarcina maximă a întregului sistem este de {n} kg.",
	},
};

// Only these reviewed kits, vehicles, display years and bar combinations. A kit
// alone is not enough. For example, 186078 is shared by the Arona and Formentor.
const reviewedBundles = [
	{
		kit: "186003",
		vehicles: ["Mitsubishi L200 KK (2015–2019)", "Mitsubishi L200 KK (2019–2023)"],
		bars: ["391000", "711300", "711320", "712300", "892000"],
	},
	{
		kit: "186007",
		vehicles: ["BMW X7 G07 (2019–2022)", "BMW X7 G07 (2022–)"],
		bars: ["391000", "711300", "711320", "712300", "721400|721400", "721420|721420", "892000"],
	},
	{
		kit: "186060",
		vehicles: ["Jaguar E-Pace X540 (2018–2020)", "Jaguar E-Pace X540 (2021–)"],
		bars: ["391000", "711300", "711320", "712300", "721400|721400", "721420|721420", "892000"],
	},
	{
		kit: "186078",
		vehicles: ["Cupra Formentor KM7 (2021–2024)", "Cupra Formentor KM7 (2024–)"],
		bars: ["390000", "711100", "711120", "712100", "721300|721200", "721320|721220", "891000"],
	},
	{
		kit: "186078",
		vehicles: ["SEAT Arona KJ7 (2018–2021)", "SEAT Arona KJ7 (2021–2026)", "SEAT Arona KJ7 (2026–)"],
		bars: ["390000", "711100", "711120", "712100", "721200|721200", "721220|721220", "891000"],
	},
	{
		kit: "186134",
		vehicles: ["Volvo V40 Cross Country 526 (2013–2016)", "Volvo V40 Cross Country 526 (2017–2019)"],
		bars: ["390000", "711200", "711220", "712200", "721300|721200", "721320|721220", "891000"],
	},
	{
		kit: "186143",
		vehicles: ["Dacia Duster HM (2018–2021)", "Dacia Duster HM (2022–2024)"],
		bars: ["390000", "711100", "711120", "712100", "721200|721200", "721220|721220", "891000"],
	},
	{
		kit: "186150",
		vehicles: ["Lynk & Co 01 (2020–2024)", "Lynk & Co 01 (2024–)"],
		bars: ["390000", "711200", "711220", "712200", "721300|721300", "721320|721320", "891000"],
	},
	{
		kit: "186192",
		vehicles: ["Porsche Taycan Cross Turismo (2025–)"],
		bars: ["390000", "711200", "711220", "712200", "721400|721300", "721420|721320", "891000"],
	},
	{
		kit: "186192",
		vehicles: ["Porsche Taycan Sport Turismo (2025–)"],
		bars: ["390000", "711200", "711220", "712200", "721400|721300", "721420|721320", "891000"],
	},
	{
		kit: "186204",
		vehicles: ["Honda Pilot YG1/2 (2023–2025)", "Honda Pilot YG1/2 (2026–)"],
		bars: ["391000", "711400", "711420", "712400", "721500|721400", "721520|721420", "892000"],
	},
];

type SubtitleProduct = {
	name: string;
	seoDescription?: string | null;
	variants?: readonly { sku?: string | null }[] | null;
};

function thuleSubtitle(
	product: SubtitleProduct,
	text: string,
	language: string,
	blocks: readonly { html: string }[],
): string {
	const copy = thuleCopy[language];
	if (!copy || !product.name.endsWith(` — ${copy.raised}`)) return text;
	const summary = text.split(": ").at(-1)?.split(/[,.]/, 1)[0];
	if (summary !== copy.stale) return text;
	if (product.variants?.length !== 1) return text;
	const sku = product.variants[0].sku ?? "";
	const match = /^(186\d{3})\|(710600|720600)\|(\d{6}(?:\|\d{6})?)\|CFMP-B-THU-/.exec(sku);
	if (!match) return text;
	const [, kit, foot, bars] = match;
	if ((foot === "720600") !== bars.includes("|")) return text;
	const reviewed = reviewedBundles.some(
		(row) =>
			row.kit === kit &&
			row.bars.includes(bars) &&
			row.vehicles.some((vehicle) => product.name.includes(vehicle) && text.includes(vehicle)),
	);
	if (!reviewed) return text;

	const first = blocks.find(({ html }) => html.startsWith("<p>"))?.html;
	if (!first) return text;
	const mount = `Thule ${foot === "710600" ? "Evo" : "Edge"} Flush Rail ${foot} + Thule Kit ${kit}`;
	let lead: string | undefined;
	if (kit === "186003") {
		// The L200 instructions and selector disagree. Preserve the request to check with Thule.
		if (!blocks.some(({ html }) => html.includes(`${mount}</`))) return text;
		lead = copy.l200;
	} else {
		const profile = kit === "186150" ? copy.raisedFlush : kit === "186204" ? copy.pilot : copy.flush;
		if (!profile) return text;
		const limit = copy.capacity.replace("{n}", kit === "186143" ? "60" : "75");
		lead = `${mount}. ${profile} ${limit}`;
	}
	if (!lead || !(first.startsWith(`<p>${lead} `) || first === `<p>${lead}</p>`)) return text;
	return first.slice(3, 3 + lead.length);
}

export function productSubtitle(
	product: SubtitleProduct,
	locale: string,
	blocks: readonly { html: string }[] = [],
): string | null {
	const text = product.seoDescription?.trim();
	if (!text || text === product.name.trim()) return null;
	const language = locale.split("-")[0];
	if (/\bThule\b/i.test(product.name)) return thuleSubtitle(product, text, language, blocks);
	if (!/\bNordrive\b/i.test(product.name)) return text;

	const pair = mounting[language];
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
