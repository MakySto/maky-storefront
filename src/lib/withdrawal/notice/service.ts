import "server-only";
import { createHash, randomUUID } from "crypto";
import {
	checkNotice,
	noticeSha256,
	sendNotice,
	type NoticeOutcome,
} from "../../forms/withdrawal-notice-client";
import { verifyOrderSelection, type SelectionProblem } from "../account-orders";
import { WITHDRAWAL_LIMITS, withdrawalExperience, type WithdrawalItem } from "../contract";
import { parseQuantity } from "../quantity";
import { manualRowProblems } from "../selection";
import { onlineFunctionProblem } from "../servable";
import { normalizeWithdrawalPhone } from "../validate";
import {
	attemptStoreReady,
	createAttempt,
	dropAttempt,
	readAttempt,
	settleAttempt,
	type Attempt,
} from "./attempt-store";
import {
	contactProblems,
	noticeLine,
	NOTICE_LEGAL_VERSION,
	NOTICE_PRIVACY_VERSION,
	noticeStatement,
	noticeText,
	serializeNotice,
	TOO_MANY_ITEMS,
	type AttemptResult,
	type ConfirmResult,
	type NoticeContent,
	type NoticeDraft,
	type OrderProblem,
	type PrepareResult,
	type RecoverResult,
} from "./notice";
import { seal, unseal } from "./sealed";

/**
 * What a customer can do with a withdrawal notice: have it composed for review, confirm it, and look
 * its result up again. Only the second one can create it. What was confirmed and not answered is also
 * finished without the customer (`recovery.ts`).
 */

/** Who is asking. Taken from the request by the server actions, never from the form. */
export interface NoticeSession {
	readonly channel: string;
	/** The hash of the browser's own key (`browserId`). */
	readonly browser: string;
	/** The signed-in customer according to the session cookie, `null` for nobody. */
	readonly user: string | null;
}

/** How long a review may be confirmed without being composed again. */
const REVIEW_VALID_MS = 2 * 60 * 60 * 1000;

interface SealedReview {
	readonly submissionId: string;
	readonly channel: string;
	readonly browser: string;
	readonly user: string | null;
	readonly expiresAt: number;
	readonly draft: NoticeDraft;
	/** Hash of the composed content the customer was shown. */
	readonly content: string;
}

const contentHash = (content: NoticeContent): string =>
	createHash("sha256").update(JSON.stringify(content)).digest("hex");

/** One answer for a foreign, duplicate, changed or oversized line, so that none can be told apart. */
function orderProblemOf(problem: SelectionProblem): OrderProblem {
	if (problem === "unavailable") return "unavailable";
	return problem === "orderNotVerified" ? "order" : "selection";
}

type Composed =
	| { readonly ok: true; readonly content: NoticeContent; readonly overviewOmitted: boolean }
	| { readonly ok: false; readonly result: Exclude<PrepareResult, { status: "review" }> };

/** A body of the greatest possible size for this content: identity and time have fixed lengths. */
const fits = (content: NoticeContent): boolean =>
	Buffer.byteLength(
		serializeNotice(content, "00000000-0000-4000-8000-000000000000", "2026-01-01T00:00:00.000Z"),
		"utf8",
	) <= WITHDRAWAL_LIMITS.bodyBytes;

/**
 * The exact notice for a draft, or everything that stands in its way.
 *
 * Called for the review and again right before the first send. For an order of the session it reads
 * the order both times and takes every name from it; the draft contributes ids and quantities only.
 */
async function compose(draft: NoticeDraft, channel: string): Promise<Composed> {
	const { order, scope } = draft;
	const contact = contactProblems(draft.contact, order.kind === "manual" ? order.identification : null);
	const partial = scope === "selectedItems";
	const rows = order.kind === "manual" && partial ? manualRowProblems(order.rows) : {};
	const lines: Record<string, string> = {};
	if (order.kind === "verified" && partial) {
		for (const line of order.lines) {
			if (!parseQuantity(line.quantity, WITHDRAWAL_LIMITS.quantityPerItem).ok) {
				lines[line.orderLineId] = "Zadajte celý počet kusov, najmenej 1.";
			}
		}
	}
	const claimed = !partial ? 0 : order.kind === "manual" ? order.rows.length : order.lines.length;
	const items =
		claimed > WITHDRAWAL_LIMITS.items
			? TOO_MANY_ITEMS
			: partial && claimed === 0
				? "Vyberte aspoň jednu položku."
				: undefined;
	const scopeProblem =
		scope === "" ? "Vyberte, či odstupujete od celej objednávky, alebo iba od časti." : undefined;

	if (
		Object.keys(contact).length + Object.keys(rows).length + Object.keys(lines).length > 0 ||
		items ||
		scope === ""
	) {
		return { ok: false, result: { status: "invalid", contact, rows, lines, items, scope: scopeProblem } };
	}

	const phone = normalizeWithdrawalPhone(draft.contact.phone);
	const note = noticeText(draft.contact.note);
	const shared = {
		customer: {
			name: noticeLine(draft.contact.name),
			email: noticeLine(draft.contact.email),
			phone: phone.ok ? phone.value : null,
		},
		scope,
		note: note === "" ? null : note,
		legalNoticeVersion: NOTICE_LEGAL_VERSION,
		privacyNoticeVersion: NOTICE_PRIVACY_VERSION,
	};

	if (order.kind === "manual") {
		const orderNumber = noticeLine(order.identification);
		const content: NoticeContent = {
			...shared,
			source: "guest",
			// An identifier typed by hand stays a description. It is never matched here, and the answer
			// does not say whether such an order exists.
			contract: { orderNumber, saleorOrderId: null, saleorCustomerId: null },
			items: partial
				? order.rows.map((row): WithdrawalItem => {
						const quantity = parseQuantity(row.quantity);
						if (!quantity.ok) throw new Error("A manual row passed the check without a quantity");
						return {
							orderLineId: null,
							productName: noticeLine(row.productName),
							sku: noticeLine(row.sku) || null,
							quantity: quantity.value,
						};
					})
				: [],
			customerOrderItems: [],
			customerStatement: noticeStatement(orderNumber, scope),
		};
		return fits(content)
			? { ok: true, content, overviewOmitted: false }
			: { ok: false, result: { status: "tooLarge" } };
	}

	const selection = await verifyOrderSelection({
		channel,
		claimedOrderId: order.orderId,
		claimedLines: partial ? order.lines : [],
	});
	if (!selection.ok) {
		console.warn("[withdrawal] order-not-verified", JSON.stringify({ problem: selection.problem }));
		return { ok: false, result: { status: "orderProblem", problem: orderProblemOf(selection.problem) } };
	}
	const verified = selection.value;
	const content: NoticeContent = {
		...shared,
		source: "account",
		contract: {
			orderNumber: verified.orderNumber,
			saleorOrderId: verified.saleorOrderId,
			saleorCustomerId: null,
		},
		items: verified.lines.map((line) => {
			const sku = noticeLine(line.sku ?? "");
			return {
				orderLineId: line.id,
				productName: noticeLine(line.productName),
				// The line id says which goods these are; a code the contract cannot carry adds nothing.
				sku: sku !== "" && [...sku].length <= WITHDRAWAL_LIMITS.sku ? sku : null,
				quantity: line.quantity,
			};
		}),
		// The optional overview of a whole order: complete, or not there at all.
		customerOrderItems: partial
			? []
			: (verified.customerOrderItems ?? []).map((item) => ({
					name: noticeLine(item.name),
					quantity: item.quantity,
				})),
		customerStatement: noticeStatement(verified.orderNumber, scope),
	};
	if (fits(content)) {
		return { ok: true, content, overviewOmitted: !partial && verified.customerOrderItems === null };
	}
	const withoutOverview = { ...content, customerOrderItems: [] };
	return !partial && fits(withoutOverview)
		? { ok: true, content: withoutOverview, overviewOmitted: true }
		: { ok: false, result: { status: "tooLarge" } };
}

const servesNotice = (): boolean =>
	withdrawalExperience() === "returns-v3" && onlineFunctionProblem() === null;

export async function prepareNotice(draft: NoticeDraft, session: NoticeSession): Promise<PrepareResult> {
	// The store is asked here, before the customer confirms anything it could not keep.
	if (!servesNotice() || !(await attemptStoreReady())) return { status: "off" };
	if (draft.website !== "") return { status: "honeypot" };

	const composed = await compose(draft, session.channel);
	if (!composed.ok) return composed.result;
	const { content, overviewOmitted } = composed;

	const submissionId = randomUUID();
	const review: SealedReview = {
		submissionId,
		channel: session.channel,
		browser: session.browser,
		user: session.user,
		expiresAt: Date.now() + REVIEW_VALID_MS,
		draft,
		content: contentHash(content),
	};
	return {
		status: "review",
		token: seal("review", review),
		reference: submissionId,
		review: {
			orderNumber: content.contract.orderNumber,
			verified: content.source === "account",
			customer: content.customer,
			scope: content.scope,
			items: content.items.map(({ productName, quantity, sku }) => ({ productName, quantity, sku })),
			overview: content.customerOrderItems,
			overviewOmitted,
			statement: content.customerStatement,
			note: content.note,
		},
	};
}

/** The address of a reviewed notice, for the limit on confirmations per address. */
export function reviewedAddress(token: string): string | null {
	const review = unseal("review", token) as SealedReview | null;
	return review ? noticeLine(review.draft.contact.email).toLowerCase() : null;
}

/** What the customer may be told about an attempt that already existed before this request. */
async function resultOf(attempt: Attempt, outcome: NoticeOutcome): Promise<AttemptResult> {
	switch (outcome.status) {
		case "accepted":
			if (attempt.rawBody !== null || attempt.unseen) {
				await settleAttempt(attempt).catch(() => console.error("[withdrawal] attempt-not-settled"));
			}
			return { status: "received", receipt: outcome.receipt };
		case "stored":
		case "missing":
		case "conflict":
			return { status: outcome.status };
		// A refusal of this request does not say what happened to the one before it.
		case "refused":
		case "uncertain":
			return attempt.rawBody === null ? { status: "uncertain" } : { status: "uncertain", kept: true };
	}
}

/** Allowed after a sign-in or a sign-out, never after a change from one customer to another. */
const sameOrNobody = (a: string | null, b: string | null): boolean => a === b || a === null || b === null;

/**
 * The customer pressed "Potvrdiť odstúpenie od zmluvy". The only place where a notice begins.
 *
 * The order of the steps is the point: everything that can fail without consequences fails first,
 * then the exact bytes are on the disk, and only then does the first request leave.
 */
export async function confirmNotice(token: string, session: NoticeSession): Promise<ConfirmResult> {
	const review = unseal("review", token) as SealedReview | null;
	if (!review || review.browser !== session.browser || review.channel !== session.channel) {
		return { status: "reviewAgain", reason: "expired" };
	}
	if (!sameOrNobody(review.user, session.user)) return { status: "identityChanged" };
	// A notice described by hand does not depend on the sign-in; an order of the account does.
	if (review.draft.order.kind === "verified" && review.user !== session.user) {
		return session.user === null ? { status: "sessionLost" } : { status: "identityChanged" };
	}

	// Without the store nobody can tell whether an earlier click has already sent this notice.
	if (!(await attemptStoreReady())) return { status: "uncertain" };
	// This attempt may already be on its way: a second click, a second request or a lost answer.
	const known = await readAttempt(review.browser, review.submissionId);
	if (known) return alreadyConfirmed(known, session);

	// Only now: "switched off, nothing was sent" must not be said about a notice sent a moment ago.
	if (!servesNotice()) return { status: "off" };
	if (review.expiresAt < Date.now()) return { status: "reviewAgain", reason: "expired" };

	const composed = await compose(review.draft, session.channel);
	if (!composed.ok) {
		return composed.result.status === "orderProblem"
			? composed.result
			: { status: "reviewAgain", reason: "changed" };
	}
	if (contentHash(composed.content) !== review.content) return { status: "reviewAgain", reason: "changed" };

	const now = new Date();
	const rawBody = serializeNotice(composed.content, review.submissionId, now.toISOString());
	const attempt: Attempt = {
		submissionId: review.submissionId,
		browser: session.browser,
		user: session.user,
		channel: session.channel,
		createdAt: now.getTime(),
		requestSha256: noticeSha256(rawBody),
		rawBody,
	};
	const created = await createAttempt(attempt).catch(() => "unknown" as const);
	if (created === "failed" || created === "unknown") {
		console.error("[withdrawal] attempt-not-written");
		// Nothing has left this server. "Not stored" is a fact only when nothing was left behind either:
		// what stays in the store is sent later.
		return { status: created === "failed" ? "notStored" : "uncertain" };
	}
	if (created === "exists") {
		const other = await readAttempt(review.browser, review.submissionId);
		return other ? alreadyConfirmed(other, session) : { status: "uncertain" };
	}

	const outcome = await sendNotice(attempt.submissionId, rawBody);
	if (outcome.status === "refused") {
		// The first and only request of a new identity, refused before any write.
		try {
			await dropAttempt(attempt);
		} catch {
			// The server would send it later, so the customer must not write another one now.
			console.error("[withdrawal] attempt-not-dropped");
			return { status: "uncertain", kept: true };
		}
		return { status: "notStored" };
	}
	return resultOf(attempt, outcome);
}

/** The second of two confirmations looks; it never sends. "Missing" here may only mean "not yet". */
async function alreadyConfirmed(attempt: Attempt, session: NoticeSession): Promise<ConfirmResult> {
	if (attempt.user !== session.user) return { status: "identityChanged" };
	const result = await resultOf(attempt, await checkNotice(attempt.submissionId, attempt.requestSha256));
	return result.status === "missing" ? { status: "uncertain", kept: true } : result;
}

/**
 * Look an attempt up again.
 *
 * `check` only asks and may run when a page opens. `complete` sends the original bytes once more,
 * which finishes the notice when the CMS does not have it, so it runs only after the customer was
 * told exactly that and pressed the button.
 */
export async function recoverNotice(
	reference: string,
	mode: "check" | "complete",
	session: NoticeSession,
): Promise<RecoverResult> {
	if (!(await attemptStoreReady())) return { status: "uncertain" };
	const attempt = await readAttempt(session.browser, reference);
	if (!attempt || attempt.channel !== session.channel) return { status: "noAttempt" };
	if (attempt.user !== session.user) {
		return { status: "denied", signIn: attempt.user !== null && session.user === null };
	}
	const outcome =
		mode === "complete" && attempt.rawBody !== null
			? await sendNotice(attempt.submissionId, attempt.rawBody)
			: await checkNotice(attempt.submissionId, attempt.requestSha256);
	return resultOf(attempt, outcome);
}
