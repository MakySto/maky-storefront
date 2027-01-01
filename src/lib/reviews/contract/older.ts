import { type Capabilities, type PublicQuestion } from "./types.generated";

/**
 * An answer of a CMS that is still at 1.1, in the shape the rest of the code reads. Nothing is guessed: a part
 * the older CMS does not know is off, a wording without its number cannot be agreed to, and an answer about fit
 * without its proof is not an answer.
 */

type Json = Readonly<Record<string, unknown>>;

const PARTS_OFF: Partial<Capabilities> = { cards: false, editing: false, fit: false, guests: false };

const ownQuestions = (body: Json): Json => ({
	...body,
	questions: (body.questions as Json[]).map((question) => ({
		...question,
		proposal: null,
		proposalRevision: null,
	})),
});

const RAISED: Readonly<Record<string, (body: Json) => Json>> = {
	"public.settings": (body) => ({
		...body,
		capabilities: { ...PARTS_OFF, ...(body.capabilities as Json) },
	}),
	"public.rated": (body) => ({
		...body,
		next: null,
		revision: null,
		// The older CMS says "off" for more than it can put in order as well, and either way there is no order.
		state: body.enabled ? "complete" : "off",
		total: (body.items as unknown[]).length,
	}),
	"public.questions": (body) => ({
		...body,
		questions: (body.questions as PublicQuestion[]).flatMap((pair) => {
			const answers = pair.answers
				.filter(({ basis }) => !basis)
				.map((answer) => ({ ...answer, class: answer.by === "maky" ? "general" : "experience" }));
			return answers.some(({ by }) => by === "maky") ? [{ ...pair, answers }] : [];
		}),
	}),
	"response.mine": (body) => ({ ...body, next: null }),
	"response.questions.mine": (body) => ({ ...ownQuestions(body), next: null }),
	"response.questions.follow-up": ownQuestions,
	"response.questions.withdraw": ownQuestions,
	"response.questions.accept-proposal": ownQuestions,
};

export const raisedFromOlder = (definition: string, body: unknown): unknown =>
	RAISED[definition]?.(body as Json) ?? body;
