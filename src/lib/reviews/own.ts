import "server-only";
import { reviewsCommand } from "./client";
import { resultOf } from "./command";
import { type Actor, type OwnQuestion, type OwnReview, type Purchase } from "./contract/types.generated";
import { done, type Result } from "./result";

/** What one customer may see of their own: purchases, ratings, questions. Asked for every time, kept nowhere. */

export async function purchasesOf(actor: Actor): Promise<Result<readonly Purchase[]>> {
	const result = resultOf(await reviewsCommand("eligibility", { actor }));
	return result.ok ? done(result.value.purchases) : result;
}

export async function reviewsOf(actor: Actor): Promise<Result<readonly OwnReview[]>> {
	const result = resultOf(await reviewsCommand("mine", { actor }));
	return result.ok ? done(result.value.reviews) : result;
}

export async function questionsOf(actor: Actor): Promise<Result<readonly OwnQuestion[]>> {
	const result = resultOf(await reviewsCommand("questions/mine", { actor }));
	return result.ok ? done(result.value.questions) : result;
}
