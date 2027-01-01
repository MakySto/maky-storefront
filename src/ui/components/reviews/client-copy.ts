import { type ReviewsCopy } from "@/lib/reviews/copy";
import { type OwnCopy } from "./own-rating";
import { type OwnQuestionCopy } from "./own-question";

/** The parts of the texts a page hands to its components in the browser: what they print and nothing else. */

export const ownCopy = ({
	account,
	aspect,
	counts,
	dictionary,
	errors,
	form,
	list,
	locale,
	parts,
	sent,
	stars,
}: ReviewsCopy): OwnCopy => ({
	account,
	aspect,
	counts,
	dictionary,
	errors,
	form,
	list,
	locale,
	parts,
	sent,
	stars,
});

export const questionCopy = ({ errors, locale, question }: ReviewsCopy): OwnQuestionCopy => ({
	errors,
	locale,
	question,
});
