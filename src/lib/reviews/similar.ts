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
	words("ako aky aka ake kolko aby alebo tento tato toto mate mozem moze bude este dobry den prosim chcem"),
);

/** The stem is enough: "nosnosť" also finds "nosnosti". */
const stem = (word: string): string => word.slice(0, Math.max(4, word.length - 2));

const asked = (value: string): string[] => words(value).filter((word) => !EMPTY_WORDS.has(word));

export function closest<T>(
	typed: string,
	items: readonly T[],
	textOf: (item: T) => string,
	most: number,
): T[] {
	const stems = asked(typed).map(stem);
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
