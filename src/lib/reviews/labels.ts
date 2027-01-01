import { counted, filled, type ReviewsCopy } from "./copy";
import { displayMean } from "./maths";

/** "4,6 z 5", "28 hodnotení" and the both together, from the votes themselves. */
export function ratingWords(
	stars1to5: readonly number[],
	copy: Pick<ReviewsCopy, "stars" | "counts" | "locale">,
) {
	const count = stars1to5.reduce((sum, votes) => sum + votes, 0);
	const mean = displayMean(stars1to5, copy.locale);
	const votes = counted(copy.counts.ratings, count, copy.locale);
	return {
		mean,
		count,
		value: mean && filled(copy.stars.outOf, { value: mean }),
		votes,
		whole: mean ? `${filled(copy.stars.outOf, { value: mean })}, ${votes}` : votes,
		/** For drawing the stars. */
		exact: count ? stars1to5.reduce((sum, each, index) => sum + each * (index + 1), 0) / count : 0,
	};
}

/** The question and the answer in words. `null` for a pair these texts do not know. */
export function answerWords(
	copy: Pick<ReviewsCopy, "dictionary">,
	{ dictionary, question, option }: { dictionary: string; question: string; option: string },
): { readonly question: string; readonly answer: string } | null {
	const known = copy.dictionary[dictionary]?.[question];
	const answer = known?.options[option];
	return known && answer ? { question: known.short, answer } : null;
}
