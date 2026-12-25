import { type PublicQuestion } from "./contract/types.generated";

/** A question as one shopper sees it. */
export interface ShownQuestion extends PublicQuestion {
	/** Our answer is about this car and the shopper has chosen another one. The answer itself is left out. */
	readonly otherCar: string | null;
}

const words = (name: string): readonly string[] =>
	name
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);

/** The same car, one of the two names perhaps longer by a make or a body. Anything else is another car. */
export function sameCar(one: string, other: string): boolean {
	const [a, b] = [words(one), words(other)];
	const within = (part: readonly string[], whole: readonly string[]) =>
		part.length > 0 && part.every((word) => whole.includes(word));
	return within(a, b) || within(b, a);
}

/**
 * An answer about fit is an answer about one car. Somebody who has chosen another car must not read it as an
 * answer about theirs, so they are told which car it was for and nothing of what it said.
 */
export const shownTo = (questions: readonly PublicQuestion[], mine: string | null): ShownQuestion[] =>
	questions.map((question) => {
		const about = question.answers.find(({ basis }) => basis?.vehicle)?.basis?.vehicle ?? null;
		return mine && about && !sameCar(mine, about)
			? { ...question, answers: [], otherCar: about }
			: { ...question, otherCar: null };
	});
