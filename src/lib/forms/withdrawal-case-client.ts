import "server-only";
import { randomUUID } from "crypto";
import {
	CASE_CONTRACT,
	CASE_NEXT,
	CASE_STATUSES,
	PICKUP_STATES,
	type CaseAnswer,
	type CaseCommand,
	type CaseLinkAnswer,
	type WithdrawalCase,
} from "../withdrawal/case/case";
import { errorCodeOf, postSigned } from "./signed-post";

/** The proof as the CMS wants it. Built on the server only, from something the server verified. */
export type VerifiedCaseProof =
	| { readonly kind: "attempt"; readonly submissionId: string; readonly requestSha256: string }
	| { readonly kind: "account"; readonly saleorOrderId: string }
	| { readonly kind: "link"; readonly token: string };

const RESPONSE_MAX_BYTES = 1_000_000;

type Fields = Readonly<Record<string, unknown>>;
const isFields = (value: unknown): value is Fields =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const orNull = (value: unknown, check: (value: unknown) => boolean): boolean =>
	value === null || check(value);
const isOneOf = (value: unknown, allowed: readonly string[]): boolean =>
	isText(value) && allowed.includes(value);

const isMoney = (value: Fields): boolean =>
	isCount(value.amountMinor) && isText(value.currency) && /^[A-Z]{3}$/.test(value.currency);

const isQuote = (value: unknown): boolean =>
	isFields(value) &&
	isMoney(value) &&
	isCount(value.version) &&
	[value.digest, value.terms].every(isText) &&
	[value.collectFrom, value.collectTo, value.validUntil].every(isTime) &&
	orNull(value.decidedAt, isTime);

const isBooking = (value: unknown): boolean =>
	isFields(value) && [value.carrier, value.carrierReference].every(isText) && isTime(value.collectOn);

/** Exactly what the page relies on. An answer that differs is not shown at all, not partly guessed. */
function isCase(value: unknown): value is WithdrawalCase {
	if (!isFields(value)) return false;
	const { goods, pickup, payments } = value;
	return (
		isText(value.submissionNumber) &&
		/^ODS-\d{4}-\d{6}$/.test(value.submissionNumber) &&
		isText(value.orderNumber) &&
		isTime(value.receivedAt) &&
		isTime(value.updatedAt) &&
		orNull(value.sentAt, isTime) &&
		orNull(value.returnBy, isTime) &&
		isOneOf(value.status, CASE_STATUSES) &&
		isOneOf(value.next, CASE_NEXT) &&
		isFields(goods) &&
		orNull(goods.receivedOn, isTime) &&
		orNull(goods.dispatchedOn, isTime) &&
		Array.isArray(goods.lines) &&
		goods.lines.every(
			(line) => isFields(line) && isText(line.name) && isCount(line.quantity) && isCount(line.received),
		) &&
		isFields(pickup) &&
		isOneOf(pickup.state, PICKUP_STATES) &&
		typeof pickup.open === "boolean" &&
		orNull(pickup.quote, isQuote) &&
		orNull(pickup.booking, isBooking) &&
		// A state without its proof is not said: no "booked" without the carrier's own data.
		(pickup.state !== "booked" || pickup.booking !== null) &&
		(value.next !== "handOver" || pickup.booking !== null) &&
		(pickup.quote !== null ||
			(value.next !== "answerQuote" && !["quoted", "expired", "accepted"].includes(String(pickup.state)))) &&
		Array.isArray(payments) &&
		payments.every((payment) => isFields(payment) && isMoney(payment) && isTime(payment.paidAt))
	);
}

const REFUSED: Readonly<Record<string, "off" | "denied" | "changed" | "invalid">> = {
	WITHDRAWAL_CASE_OFF: "off",
	WITHDRAWAL_CASE_NOT_FOUND: "denied",
	WITHDRAWAL_QUOTE_NOT_AVAILABLE: "changed",
	WITHDRAWAL_CASE_CLOSED: "changed",
	WITHDRAWAL_CASE_CHANGED: "changed",
	INVALID_REQUEST: "invalid",
};

const log = (event: string, detail: Record<string, unknown>) =>
	console.error(`[withdrawal] ${event}`, JSON.stringify(detail));

async function post(path: string, requestId: string, body: Record<string, unknown>) {
	const answer = await postSigned(
		path,
		requestId,
		JSON.stringify({ contract: CASE_CONTRACT, requestId, ...body }),
		RESPONSE_MAX_BYTES,
	);
	if (answer.status === null) {
		log("case-unavailable", { reason: answer.reason });
		return { status: "unavailable" } as const;
	}
	const code = answer.status >= 400 ? errorCodeOf(answer.body) : null;
	const refused = code ? REFUSED[code] : undefined;
	if (refused) return { status: refused } as const;
	if (answer.status !== 200 || !isFields(answer.body) || answer.body.ok !== true) {
		log("case-unavailable", { reason: `HTTP ${answer.status}`, code });
		return { status: "unavailable" } as const;
	}
	return { status: "ok", body: answer.body } as const;
}

/** The status of the proven cases, after one optional answer of the customer. */
export async function askCase(proof: VerifiedCaseProof, command: CaseCommand | null): Promise<CaseAnswer> {
	const answer = await post("/api/forms/withdrawal/case", command?.requestId ?? randomUUID(), {
		proof,
		submissionNumber: command?.submissionNumber ?? null,
		action: command?.action ?? null,
	});
	if (answer.status !== "ok") return answer;
	const { cases } = answer.body;
	if (Array.isArray(cases) && cases.every(isCase)) return { status: "ok", cases };
	log("case-unavailable", { reason: "answer outside the contract" });
	return { status: "unavailable" };
}

/** Sends a link to the address of the notice when both belong together. Never says whether they do. */
export async function askCaseLink(submissionNumber: string, email: string): Promise<CaseLinkAnswer> {
	const answer = await post("/api/forms/withdrawal/case-link", randomUUID(), { submissionNumber, email });
	switch (answer.status) {
		case "ok":
			return { status: "sent" };
		case "off":
		case "invalid":
			return { status: answer.status };
		default:
			return { status: "unavailable" };
	}
}
