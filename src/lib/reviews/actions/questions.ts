"use server";

import { getProductOutcome } from "@/lib/saleor/product-outcome";
import { accountAlone, actorFor } from "../actor";
import { reviewsCommand } from "../client";
import { limited, resultOf } from "../command";
import { type Actor, type OwnQuestion } from "../contract/types.generated";
import { fitVersionOf } from "../fit-basis";
import { readGuestSession, visitorId } from "../guest";
import { reviewsMarket } from "../markets";
import { validQuestions } from "../public";
import { done, failure, type Result } from "../result";
import { closest } from "../similar";

/**
 * Questions about a product. The question travels in the body of a request and nowhere else: not in an
 * address, not to a search service and not to the CMS before the customer sends it.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]{1,120}@[^\s@]{1,120}\.[^\s@]{2,40}$/;

export interface AskedProduct {
	readonly slug: string;
	readonly variantId: string;
}

/** The product as Saleor knows it. The browser only names it. */
async function productOf(channel: string, { slug, variantId }: AskedProduct) {
	const outcome = await getProductOutcome(String(slug), channel);
	if (outcome.status !== "found") return null;
	const { id, name, slug: ownSlug, variants } = outcome.resource;
	const variant = variants?.find((each) => each.id === variantId);
	return variant
		? {
				name,
				productId: id,
				slug: ownSlug,
				variantId: variant.id,
				variantName: (variants?.length ?? 0) > 1 ? variant.name : null,
			}
		: null;
}

export interface AskedQuestion {
	readonly attempt: string;
	readonly product: AskedProduct;
	readonly question: string;
	readonly email: string;
	readonly vehicle: string | null;
	readonly mayPublish: boolean;
}

export interface Received {
	/** False: we wrote to the mailbox and wait for a click in it. */
	readonly emailConfirmed: boolean;
}

export async function askQuestion(channel: string, input: AskedQuestion): Promise<Result<Received>> {
	const market = reviewsMarket(channel);
	if (!market) return failure("CAPABILITY_OFF");
	const held = await limited("ask");
	if (held) return held;
	const [question, email] = [String(input.question ?? "").trim(), String(input.email ?? "").trim()];
	if (!UUID.test(input.attempt)) return failure("INVALID_REQUEST");
	if (!question) return failure("INVALID_REQUEST", { field: "question" });
	if (!EMAIL.test(email)) return failure("INVALID_REQUEST", { field: "email" });
	const product = await productOf(channel, input.product);
	if (!product) return failure("NOT_FOUND");
	// A signed-in customer does not have to prove their own address again.
	const account = await accountAlone();
	const result = resultOf(
		await reviewsCommand(
			"questions",
			{
				actor: account.ok ? account.value : null,
				email,
				fitVersion: await fitVersionOf(product),
				language: market.language,
				market: market.code,
				mayPublish: input.mayPublish === true,
				product,
				question,
				vehicle: input.vehicle?.trim() || null,
				visitor: await visitorId(),
			},
			input.attempt,
		),
	);
	return result.ok ? done({ emailConfirmed: result.value.emailConfirmed }) : result;
}

export interface FoundAnswer {
	readonly id: string;
	readonly question: string;
	readonly answer: string;
}

/** Answers already published at this product. What is being typed is compared here and leaves no trace. */
export async function similarAnswers(
	channel: string,
	product: AskedProduct,
	typed: string,
): Promise<readonly FoundAnswer[]> {
	const market = reviewsMarket(channel);
	if (!market || typeof typed !== "string" || typed.length > 2_000 || (await limited("read"))) return [];
	const known = await productOf(channel, product);
	if (!known) return [];
	const questions = await validQuestions(market, known.productId, known.variantId);
	if (questions.status !== "ok") return [];
	return closest(
		typed,
		questions.value,
		({ question, answers }) => [question, ...answers.map(({ text }) => text)].join(" "),
		2,
	).map(({ id, question, answers }) => ({ id, question, answer: answers[0]?.text ?? "" }));
}

// --- The customer's own question ------------------------------------------------------------------------------

/** The page of one question is opened by a link, the list of all of them by the account. */
export type QuestionDoor = "guest" | "account";

async function questioner(channel: string, door: QuestionDoor): Promise<Result<Actor>> {
	if (!reviewsMarket(channel)) return failure("CAPABILITY_OFF");
	const held = await limited("write");
	if (held) return held;
	if (door === "account") return accountAlone();
	const session = await readGuestSession("question");
	return session ? done({ type: "session", session }) : failure("SESSION_ENDED");
}

type Own = Promise<Result<readonly OwnQuestion[]>>;

export async function followUpQuestion(
	channel: string,
	door: QuestionDoor,
	{ id, text, mayPublish }: { id: string; text?: string; mayPublish?: boolean },
): Own {
	const actor = await questioner(channel, door);
	if (!actor.ok) return actor;
	const result = resultOf(
		await reviewsCommand("questions/follow-up", {
			actor: actor.value,
			id,
			text: text?.trim() || null,
			mayPublish: mayPublish ?? null,
		}),
	);
	return result.ok ? done(result.value.questions) : result;
}

export async function acceptQuestionWording(channel: string, door: QuestionDoor, id: string): Own {
	const actor = await questioner(channel, door);
	if (!actor.ok) return actor;
	const result = resultOf(await reviewsCommand("questions/accept-proposal", { actor: actor.value, id }));
	return result.ok ? done(result.value.questions) : result;
}

export async function withdrawQuestion(channel: string, door: QuestionDoor, id: string): Own {
	const actor = await questioner(channel, door);
	if (!actor.ok) return actor;
	const result = resultOf(await reviewsCommand("questions/withdraw", { actor: actor.value, id }));
	return result.ok ? done(result.value.questions) : result;
}

/** A buyer's own experience under our answer. Off with the community switch, and always checked first. */
export async function answerAsBuyer(
	channel: string,
	{ id, order, text }: { id: string; order: string; text: string },
): Promise<Result<null>> {
	const market = reviewsMarket(channel);
	if (!market) return failure("CAPABILITY_OFF");
	const held = await limited("write");
	if (held) return held;
	const actor = await actorFor(market, { as: "account", order });
	if (!actor.ok) return actor;
	const result = resultOf(
		await reviewsCommand("questions/buyer-answer", { actor: actor.value, id, text: text.trim() }),
	);
	return result.ok ? done(null) : result;
}
