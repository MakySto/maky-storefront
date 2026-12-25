"use server";

import { getProductOutcome } from "@/lib/saleor/product-outcome";
import { accountAlone } from "../actor";
import { reviewsCommand } from "../client";
import { limited, resultOf } from "../command";
import { type Actor, type OwnQuestion } from "../contract/types.generated";
import { fitVersionOf } from "../fit-basis";
import { readGuestSession, visitorId } from "../guest";
import { writtenMarket } from "../markets";
import { readAccountOrders } from "../orders";
import { questionsOf } from "../own";
import { done, failure, type Result } from "../result";
import { allowed } from "../settings";

/**
 * Questions about a product. What somebody is typing stays in their browser, where the answers already
 * published are searched too (`similar.ts`). The question leaves it once, in the body of the request below.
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
	const on = await allowed(channel, "questions");
	if (!on.ok) return on;
	const market = on.value;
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

// --- The customer's own question ------------------------------------------------------------------------------

/** The page of one question is opened by a link, the list of all of them by the account. */
export type QuestionDoor = "guest" | "account";

/**
 * A new permission to publish needs the switch. Reading one's own question, adding to it, taking it or a
 * permission back never does: with questions switched off the conversation still belongs to the two who have it.
 */
async function questioner(channel: string, door: QuestionDoor, publishes = false): Promise<Result<Actor>> {
	if (publishes) {
		const on = await allowed(channel, "questions");
		if (!on.ok) return on;
	}
	if (!writtenMarket(channel)) return failure("CAPABILITY_OFF");
	const held = await limited("write");
	if (held) return held;
	if (door === "account") return accountAlone();
	const session = await readGuestSession("question");
	return session ? done({ type: "session", session }) : failure("SESSION_ENDED");
}

type Own = Promise<Result<readonly OwnQuestion[]>>;

export async function currentQuestions(channel: string, door: QuestionDoor): Own {
	const actor = await questioner(channel, door);
	return actor.ok ? questionsOf(actor.value) : actor;
}

export async function followUpQuestion(
	channel: string,
	door: QuestionDoor,
	{ id, text, mayPublish }: { id: string; text?: string; mayPublish?: boolean },
): Own {
	const actor = await questioner(channel, door, mayPublish === true);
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

/**
 * Agreement with one exact wording. The revision is the one that stood on the screen, so a proposal that was
 * rewritten meanwhile is refused with `VERSION_CONFLICT` and never agreed to unseen.
 */
export async function acceptQuestionWording(
	channel: string,
	door: QuestionDoor,
	{ id, proposalRevision }: { id: string; proposalRevision: number },
): Own {
	if (!Number.isInteger(proposalRevision) || proposalRevision < 1) return failure("INVALID_REQUEST");
	const actor = await questioner(channel, door, true);
	if (!actor.ok) return actor;
	const command = { actor: actor.value, id, mayPublish: true, proposalRevision } as const;
	const result = resultOf(await reviewsCommand("questions/accept-proposal", command));
	return result.ok ? done(result.value.questions) : result;
}

export async function withdrawQuestion(channel: string, door: QuestionDoor, id: string): Own {
	const actor = await questioner(channel, door);
	if (!actor.ok) return actor;
	const result = resultOf(await reviewsCommand("questions/withdraw", { actor: actor.value, id }));
	return result.ok ? done(result.value.questions) : result;
}

/** The search through the orders ends here, in time and in pages, so one press never keeps Saleor busy. */
const SEARCH_MS = 20_000;
const PAGES_AT_MOST = 250;

/**
 * A buyer's own experience under our answer. Off with the community switch, and always checked first. The
 * browser says what is answered and nothing about a purchase: it is found among the orders of the account, one
 * page after another, and the CMS compares it with the question once more. An order the CMS does not take, a
 * cancelled one above all, does not end the search: the same thing may have been bought before.
 */
export async function answerAsBuyer(
	channel: string,
	{ id, variantId, text }: { id: string; variantId: string; text: string },
): Promise<Result<null>> {
	const on = await allowed(channel, "questions", "community");
	if (!on.ok) return on;
	const held = await limited("write");
	if (held) return held;
	const until = Date.now() + SEARCH_MS;
	let after: string | undefined;
	for (let page = 0; page < PAGES_AT_MOST && Date.now() < until; page += 1) {
		const read = await readAccountOrders(on.value, { after });
		if (read.status !== "ok")
			return failure(read.status === "signed-out" ? "SIGNED_OUT" : "ORDERS_UNAVAILABLE");
		const orders = read.actor.orders.filter(({ lines }) =>
			lines.some((line) => line.variantId === variantId),
		);
		if (orders.length > 0) {
			const actor = { ...read.actor, orders };
			const result = resultOf(
				await reviewsCommand("questions/buyer-answer", { actor, id, text: text.trim() }),
			);
			if (result.ok) return done(null);
			if (result.code !== "CHOICE_NOT_ALLOWED") return result;
		}
		if (!read.next) return failure("CHOICE_NOT_ALLOWED");
		after = read.next;
	}
	// Not looked through to the end, so nobody is told that they did not buy it.
	return failure("ORDERS_UNAVAILABLE");
}
