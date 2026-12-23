import "server-only";
import { randomUUID } from "node:crypto";
import { readFormsConnection, type FormsConnection } from "@/lib/forms/env";
import { formsTimestampSeconds } from "@/lib/withdrawal/contract";
import { contractViolations, signedOperation, type ReviewsOperation } from "./contract/schema";
import {
	type PublicQuestions,
	type PublicRated,
	type PublicReviews,
	type PublicSettings,
	type PublicShop,
	type PublicSummaries,
	type PublicSummariesRequest,
	type ReviewsErrorCode,
	type ReviewsOperations,
} from "./contract/types.generated";
import manifest from "./contract/reviews-v1/manifest.json";
import registry from "./contract/reviews-v1/operations.json";
import { signReviewsRequest } from "./signature";

/**
 * The only way the storefront talks to the reviews of the CMS.
 *
 *   Next.js server ── Cloudflare Access service token ──▶ Payload /api/reviews/v1/public/*   (reads)
 *                   ── the same token + a signature ────▶ Payload /api/reviews/v1/<operation> (everything else)
 *
 * The connection is the one of the forms (`lib/forms/env.ts`): one host, one service token, one shared
 * secret. The browser never talks to the CMS.
 *
 * Every answer is held to the contract before anything reads it, so a field that must not be public, or one
 * that is missing, ends here as "unavailable" and never on a page. Log lines carry the operation, the status
 * and the code. They never carry a body, an address with a query, a token or an e-mail.
 */

export type ReviewsOutcome<T> =
	| { readonly status: "ok"; readonly value: T }
	/** The CMS answered and refused. Nothing was stored. */
	| {
			readonly status: "rejected";
			readonly code: ReviewsErrorCode;
			readonly field: string | null;
			readonly retryAfterSeconds: number | null;
			readonly reference: string | null;
	  }
	/** No answer, or an answer that says nothing. A command may still have been stored. */
	| { readonly status: "unavailable" }
	/** No connection is configured. Asking again does not help. */
	| { readonly status: "notConfigured" };

const READ_TIMEOUT_MS = 4_000;
const MEDIA_TIMEOUT_MS = 30_000;

/** Refusals that mean "later", not "no": the author keeps the form and tries again. */
const LATER: ReadonlySet<string> = new Set(["AUTH_UNAVAILABLE", "INTERNAL_ERROR", "ORDERS_UNAVAILABLE"]);

const UNAVAILABLE = { status: "unavailable" } as const;

function log(event: string, detail: Record<string, unknown>): void {
	console.error(`[reviews] ${event}`, JSON.stringify(detail));
}

/** The revision of the contract this build was written for. The CMS adds fields only for one that knows them. */
const REVISION = manifest.revision.split(".").slice(0, 2).join(".");

const headersOf = (connection: FormsConnection): Record<string, string> => ({
	"X-Maky-Reviews-Revision": REVISION,
	"CF-Access-Client-Id": connection.accessClientId,
	"CF-Access-Client-Secret": connection.accessClientSecret,
	accept: "application/json",
});

async function send(
	name: string,
	url: string,
	init: RequestInit,
	timeoutMs: number,
): Promise<{ status: number; body: unknown; retryAfter: string | null } | null> {
	try {
		const response = await fetch(url, {
			...init,
			cache: "no-store",
			// Cloudflare Access refuses with a redirect to its login page. Followed, it would read as a 200.
			redirect: "manual",
			signal: AbortSignal.timeout(timeoutMs),
		});
		const text = await response.text();
		let body: unknown = null;
		try {
			body = JSON.parse(text);
		} catch {
			// An HTML page of a proxy. The status below decides.
		}
		return { status: response.status, body, retryAfter: response.headers.get("retry-after") };
	} catch (error) {
		log("no-answer", { name, reason: error instanceof Error ? error.name : "unknown" });
		return null;
	}
}

const seconds = (value: string | null): number | null => {
	const parsed = Number.parseInt(value ?? "", 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

function refusal(name: string, answer: { status: number; body: unknown; retryAfter: string | null }) {
	if (contractViolations("error", answer.body).length > 0) {
		log("unreadable-refusal", { name, httpStatus: answer.status });
		return UNAVAILABLE;
	}
	const { error } = answer.body as { error: { code: string; field?: string; reference: string } };
	log("refused", { name, httpStatus: answer.status, code: error.code, reference: error.reference });
	if (LATER.has(error.code) || !(error.code in registry.errors)) return UNAVAILABLE;
	return {
		status: "rejected",
		code: error.code as ReviewsErrorCode,
		field: error.field ?? null,
		retryAfterSeconds: seconds(answer.retryAfter),
		reference: error.reference,
	} as const;
}

function accepted<T>(name: string, definition: string, body: unknown): ReviewsOutcome<T> {
	const [violation] = contractViolations(definition, body);
	if (violation) {
		log("contract-violation", { name, path: violation.path, keyword: violation.keyword });
		return UNAVAILABLE;
	}
	return { status: "ok", value: body as T };
}

/**
 * One signed command. `idempotencyKey` names one attempt of the customer: repeating it after a lost answer
 * returns what was stored the first time.
 */
export async function reviewsCommand<Operation extends ReviewsOperation>(
	operation: Operation,
	command: Omit<ReviewsOperations[Operation]["request"], "version">,
	idempotencyKey: string = randomUUID(),
): Promise<ReviewsOutcome<ReviewsOperations[Operation]["response"]>> {
	const connection = readFormsConnection();
	if (!connection) {
		log("not-configured", { name: operation });
		return { status: "notConfigured" };
	}
	const { path, response, status } = signedOperation(operation);
	// Serialised once: the signed bytes are the sent bytes.
	const rawBody = JSON.stringify({ version: 1, ...command });
	const timestamp = formsTimestampSeconds();
	const answer = await send(
		operation,
		`${connection.baseUrl}${path}`,
		{
			method: "POST",
			headers: {
				...headersOf(connection),
				"content-type": "application/json",
				"X-Maky-Reviews-Timestamp": timestamp,
				"Idempotency-Key": idempotencyKey,
				"X-Maky-Reviews-Signature": signReviewsRequest(connection.hmacSecret, {
					timestamp,
					operation,
					idempotencyKey,
					rawBody,
				}),
			},
			body: rawBody,
		},
		operation === "media" ? MEDIA_TIMEOUT_MS : connection.timeoutMs,
	);
	if (!answer) return UNAVAILABLE;
	if (answer.status !== status) return refusal(operation, answer);
	return accepted(operation, response, answer.body);
}

/**
 * Public reads stand on pages that sell, so a CMS that does not answer must not be asked again by every
 * visitor: after three failures in a row the reads rest for a quarter of a minute and answer "unavailable"
 * at once. A command never rests. It is somebody's own click.
 */
const REST_AFTER = 3;
const REST_MS = 15_000;
let failures = 0;
let restUntil = 0;

export function resetReviewsReads(): void {
	failures = 0;
	restUntil = 0;
}

async function read<T>(name: string, definition: string, path: string, init: RequestInit = {}) {
	const connection = readFormsConnection();
	if (!connection) return { status: "notConfigured" } as const;
	if (Date.now() < restUntil) return UNAVAILABLE;
	const answer = await send(
		name,
		`${connection.baseUrl}${path}`,
		{
			...init,
			headers: { ...headersOf(connection), ...(init.headers as Record<string, string> | undefined) },
		},
		READ_TIMEOUT_MS,
	);
	if (!answer || answer.status >= 500 || (answer.status >= 300 && answer.status < 400)) {
		failures += 1;
		if (failures >= REST_AFTER) restUntil = Date.now() + REST_MS;
		return UNAVAILABLE;
	}
	resetReviewsReads();
	return answer.status === 200 ? accepted<T>(name, definition, answer.body) : refusal(name, answer);
}

const queryOf = (values: Readonly<Record<string, string | number | null | undefined>>): string => {
	const query = new URLSearchParams();
	for (const [name, value] of Object.entries(values)) {
		if (value !== null && value !== undefined && value !== "") query.set(name, String(value));
	}
	return query.toString();
};

const { public: reads } = registry;

export const readPublicSettings = (market: string): Promise<ReviewsOutcome<PublicSettings>> =>
	read("settings", reads.settings.response, `${reads.settings.path}?${queryOf({ market })}`);

export const readPublicSummaries = (
	market: PublicSummariesRequest["market"],
	items: PublicSummariesRequest["items"],
): Promise<ReviewsOutcome<PublicSummaries>> =>
	read("summaries", reads.summaries.response, reads.summaries.path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ version: 1, market, items } satisfies PublicSummariesRequest),
	});

export interface ReviewsQuery {
	readonly market: string;
	readonly subject: string;
	readonly stars?: number | null;
	readonly photos?: 1 | null;
	readonly vehicle?: string | null;
	readonly sort?: string | null;
	readonly cursor?: string | null;
	readonly limit?: number | null;
	readonly period?: string | null;
}

export const readPublicReviews = (query: ReviewsQuery): Promise<ReviewsOutcome<PublicReviews>> =>
	read("reviews", reads.reviews.response, `${reads.reviews.path}?${queryOf({ ...query })}`);

/** Every rated product of the market, the best first: what a listing is ordered and narrowed by. */
export const readPublicRated = (market: string): Promise<ReviewsOutcome<PublicRated>> =>
	read("rated", reads.rated.response, `${reads.rated.path}?${queryOf({ market })}`);

export const readPublicShop = (market: string): Promise<ReviewsOutcome<PublicShop>> =>
	read("shop", reads.shop.response, `${reads.shop.path}?${queryOf({ market })}`);

export interface QuestionsQuery {
	readonly market: string;
	readonly subject: string;
	readonly q?: string | null;
	readonly limit?: number | null;
	readonly offset?: number | null;
}

export const readPublicQuestions = (query: QuestionsQuery): Promise<ReviewsOutcome<PublicQuestions>> =>
	read("questions", reads.questions.response, `${reads.questions.path}?${queryOf({ ...query })}`);

/** One approved photo, straight from the CMS. The caller sends the bytes on and keeps nothing. */
export async function readPublicPhoto(id: string, size: "full" | "thumb"): Promise<Response | null> {
	const connection = readFormsConnection();
	if (!connection) return null;
	try {
		const response = await fetch(
			`${connection.baseUrl}${reads.media.path.replace(":id", encodeURIComponent(id))}${
				size === "thumb" ? "?size=thumb" : ""
			}`,
			{
				headers: { ...headersOf(connection), accept: "image/webp" },
				cache: "no-store",
				redirect: "manual",
				signal: AbortSignal.timeout(READ_TIMEOUT_MS),
			},
		);
		return response.ok && response.headers.get("content-type") === "image/webp" ? response : null;
	} catch {
		return null;
	}
}
