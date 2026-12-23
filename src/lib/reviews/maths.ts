/**
 * Showing a rating (contract: `vectors/rating-maths.json`). The CMS sends the exact mean; rounding happens here
 * and only for the eye. Filters and orders use the exact number.
 */

/** Two whole numbers instead of a float, so 4.25 becomes 4.3 in every language and never 4.2. */
const tenths = (stars1to5: readonly number[]): number | null => {
	const votes = stars1to5.reduce((sum, count) => sum + count, 0);
	const points = stars1to5.reduce((sum, count, index) => sum + count * (index + 1), 0);
	return votes ? Math.floor((points * 20 + votes) / (votes * 2)) : null;
};

/** "4,3" in Slovak, "4.3" in English, `null` without a vote. */
export function displayMean(stars1to5: readonly number[], locale: string): string | null {
	const value = tenths(stars1to5);
	return value === null
		? null
		: (value / 10).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** The mean for a machine (JSON-LD): the same number the page shows, with a dot. */
export const machineMean = (stars1to5: readonly number[]): string | null => {
	const value = tenths(stars1to5);
	return value === null ? null : (value / 10).toFixed(1);
};

/** "Best rated" weighs the mean by the number of votes, so one five does not beat fifty of 4.6. */
export const BEST_RATED = { mean: 4, weight: 10 } as const;

export const bestRatedScore = (stars1to5: readonly number[]): number => {
	const votes = stars1to5.reduce((sum, count) => sum + count, 0);
	const points = stars1to5.reduce((sum, count, index) => sum + count * (index + 1), 0);
	return (points + BEST_RATED.weight * BEST_RATED.mean) / (votes + BEST_RATED.weight);
};
