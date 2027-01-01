/** Finding an answer that already exists while somebody is still writing the question. */

const folded = (value: string): string => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const words = (value: string): string[] => [
	...new Set(
		folded(value)
			.split(/[^\p{L}\p{N}]+/u)
			.filter((word) => word.length > 2),
	),
];

/** Words of a question that say nothing about its subject. */
const EMPTY_WORDS = new Set(
	words(
		"ako aky aka ake aku akej akou akych ktory ktora ktore maju kolko aby alebo tento tato toto mate mozem moze bude este dobry den prosim chcem",
	),
);

/** The stem is enough: "nosnosť" also finds "nosnosti". */
const stem = (word: string): string => word.slice(0, Math.max(4, word.length - 2));

/** How people ask about a parameter without knowing what the sheet calls it. */
const SAID_OTHERWISE: readonly (readonly [RegExp, string])[] = [
	[/unes|udrz|naloz|\bkil/, "nosnost"],
	[/\bvazi|\bvaha|tazk/, "hmotnost"],
	[/\bdlh|centim/, "dlzka"],
	[/\bhluk|\bhluc/, "hlucnost"],
	[/\bvoln|litrov/, "objem"],
];

function asked(value: string): string[] {
	const typed = folded(value);
	return [
		...words(value).filter((word) => !EMPTY_WORDS.has(word)),
		...SAID_OTHERWISE.flatMap(([said, name]) => (said.test(typed) ? [name] : [])),
	];
}

export function closest<T>(
	typed: string,
	items: readonly T[],
	textOf: (item: T) => string,
	most: number,
): T[] {
	const stems = [...new Set(asked(typed).map(stem))];
	if (!stems.length) return [];
	return items
		.map((item) => {
			const text = folded(textOf(item));
			return { item, score: stems.filter((each) => text.includes(each)).length };
		})
		.filter(({ score }) => score > 0)
		.sort((a, b) => b.score - a.score)
		.slice(0, most)
		.map(({ item }) => item);
}

const ORDER_WORDS =
	/\b(?:objednavk|zasielk|balik|kurier|sledovan|faktur|reklamac|vratit|vratenie|odstupen|storno|platb|zaplatil|ord-?\d)/;

/** Something only a person who sees the order can answer, and nothing to publish. */
export const isAboutOrder = (typed: string): boolean => ORDER_WORDS.test(folded(typed));

const FIT_WORDS =
	/\b(?:sed[ie]|sadn|pasu|padn|hodi|vhodn|kompatib|namontuj)|\b(?:na|pre) (?:moj|moje|nase|svoje|auto)\b/;

/** "Sedí to aj na Audi A4?" The page answers with the car the product is for, never with a yes. */
export const isAboutFit = (typed: string): boolean => FIT_WORDS.test(folded(typed));
