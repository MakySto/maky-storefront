import "server-only";
import { createHash } from "crypto";
import { type NoticeReceipt } from "../withdrawal/notice/notice";
import { errorCodeOf, postSigned } from "./signed-post";

/**
 * What the answers to a `returns-v3` notice mean.
 *
 * An attempt is repeated byte for byte, from the disk and possibly by another process, so nothing
 * here may build or re-serialise its body.
 */
export type NoticeOutcome =
	/** Stored, with its confirmation. */
	| { readonly status: "accepted"; readonly receipt: NoticeReceipt }
	/** Stored, the confirmation is not finished. */
	| { readonly status: "stored" }
	/** The status endpoint has no notice of this identity. */
	| { readonly status: "missing" }
	/** The identity belongs to different bytes. */
	| { readonly status: "conflict" }
	/** THIS request was refused before any write. It says nothing about an earlier one. */
	| { readonly status: "refused"; readonly code: string }
	/** Everything else: no answer, a redirect, a page instead of JSON, an unknown error. */
	| { readonly status: "uncertain"; readonly reason: string };

/** Documented in the contract as refused before the notice is written. */
const REFUSED_BEFORE_WRITE: ReadonlySet<string> = new Set([
	"INVALID_CONTENT_LENGTH",
	"INVALID_REQUEST_BODY",
	"INVALID_REQUEST",
	"MISSING_TIMESTAMP",
	"INVALID_TIMESTAMP",
	"STALE_TIMESTAMP",
	"MISSING_SIGNATURE",
	"INVALID_SIGNATURE",
	"INVALID_SUBMISSION_ID_HEADER",
	"WITHDRAWAL_EXPERIENCE_REQUIRED",
	"WITHDRAWAL_EXPERIENCE_UNAVAILABLE",
	"FORMS_BACKEND_NOT_READY",
	"FORMS_AUTH_UNAVAILABLE",
	"BODY_TOO_LARGE",
	"UNSUPPORTED_MEDIA_TYPE",
]);

const CONFIRMATION_MAX = 1_000_000;
const SLIP_MAX = 200_000;
/** Both documents at four bytes a character, and room for the envelope. */
const RESPONSE_MAX_BYTES = 4 * (CONFIRMATION_MAX + SLIP_MAX) + 10_000;

const isDocument = (value: unknown, max: number): value is string =>
	typeof value === "string" && value.startsWith("<!doctype html>") && value.length <= max;

function parseReceipt(body: unknown, duplicate: boolean): NoticeReceipt | null {
	if (typeof body !== "object" || body === null) return null;
	const envelope = body as { ok?: unknown; duplicate?: unknown; submission?: unknown };
	if (envelope.ok !== true || envelope.duplicate !== duplicate) return null;
	if (typeof envelope.submission !== "object" || envelope.submission === null) return null;
	const { submissionNumber, noticeSentAt, printConfirmationHTML, parcelSlipHTML, customerEmailStatus } =
		envelope.submission as Record<string, unknown>;

	if (typeof submissionNumber !== "string" || !/^ODS-\d{4}-\d{6}$/.test(submissionNumber)) return null;
	if (typeof noticeSentAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(noticeSentAt)) {
		return null;
	}
	if (Number.isNaN(Date.parse(noticeSentAt))) return null;
	if (!isDocument(printConfirmationHTML, CONFIRMATION_MAX)) return null;
	if (parcelSlipHTML !== null && !isDocument(parcelSlipHTML, SLIP_MAX)) return null;
	if (
		customerEmailStatus !== "sent" &&
		customerEmailStatus !== "failed" &&
		customerEmailStatus !== "pending" &&
		customerEmailStatus !== "unknown"
	) {
		return null;
	}
	return {
		submissionNumber,
		noticeSentAt,
		printConfirmationHTML,
		parcelSlipHTML,
		customerEmailStatus,
		duplicate,
	};
}

async function call(path: string, submissionId: string, rawBody: string): Promise<NoticeOutcome> {
	const log = (event: string, detail: Record<string, unknown> = {}) =>
		console.error(`[withdrawal] ${event}`, JSON.stringify({ submissionId, ...detail }));
	const uncertain = (reason: string): NoticeOutcome => {
		log("notice-uncertain", { reason });
		return { status: "uncertain", reason };
	};

	const answer = await postSigned(path, submissionId, rawBody, RESPONSE_MAX_BYTES);
	if (answer.status === null) {
		if (!answer.notSent) return uncertain(answer.reason);
		log("notice-not-configured", { reason: answer.reason });
		return { status: "refused", code: "NOT_CONFIGURED" };
	}
	const { body, status } = answer;

	if (status === 200 || status === 201) {
		const receipt = parseReceipt(body, status === 200);
		return receipt ? { status: "accepted", receipt } : uncertain("answer outside the contract");
	}

	const code = errorCodeOf(body);
	if (status >= 400 && code) {
		if (code === "WITHDRAWAL_CONFIRMATION_PENDING") {
			log("notice-confirmation-pending");
			return { status: "stored" };
		}
		if (code === "WITHDRAWAL_NOT_FOUND") return { status: "missing" };
		if (code === "SUBMISSION_ID_CONFLICT") {
			log("notice-conflict");
			return { status: "conflict" };
		}
		if (REFUSED_BEFORE_WRITE.has(code)) {
			log("notice-refused", { code });
			return { status: "refused", code };
		}
	}
	return uncertain(`HTTP ${status}`);
}

/** Create the notice, or get the original back when these bytes are already stored. */
export function sendNotice(submissionId: string, rawBody: string): Promise<NoticeOutcome> {
	return call("/api/forms/withdrawal", submissionId, rawBody);
}

/** Ask whether exactly this attempt is stored. Never creates, finishes or sends anything. */
export function checkNotice(submissionId: string, requestSha256: string): Promise<NoticeOutcome> {
	return call("/api/forms/withdrawal/status", submissionId, JSON.stringify({ submissionId, requestSha256 }));
}

export const noticeSha256 = (rawBody: string): string =>
	createHash("sha256").update(rawBody, "utf8").digest("hex");
