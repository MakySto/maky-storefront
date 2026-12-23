"use server";

import { headers } from "next/headers";
import { checkRateLimit } from "@/lib/auth/auth-rate-limit";
import { hasAuthSession } from "@/lib/auth/has-auth-session";
import { REVERSE_MAP } from "@/lib/channel-map";
import { missingFormsSettings } from "@/lib/forms/env";
import { submitWithdrawalToPayload, type FormsErrorCode } from "@/lib/forms/payload-forms-client";
import {
	loadOwnedOrder,
	loadOwnedOrderChoices,
	verifyOrderSelection,
	type OwnedOrder,
	type OwnedOrderChoices,
	type SelectionProblem,
	type VerifyOrderSelectionResult,
} from "@/lib/withdrawal/account-orders";
import { WITHDRAWAL_LIMITS, WITHDRAWAL_LOCALE, WITHDRAWAL_MARKET } from "@/lib/withdrawal/contract";
import { submitWithdrawal } from "@/lib/withdrawal/submit";
import { type WithdrawalField } from "@/lib/withdrawal/validate";

/**
 * The withdrawal server action.
 *
 * A Server Action rather than a route handler, for three reasons that all matter here:
 * Next verifies the Origin against the Host on every action invocation, which is the
 * same-origin check the brief asks for; the result comes back as action state, so the
 * confirmation renders without a redirect and no personal data ever reaches a URL; and
 * the whole path is server-only, so no credential can be reachable from the bundle.
 */

export interface WithdrawalReceipt {
	readonly submissionNumber: string;
	readonly printConfirmationHTML: string;
	readonly parcelSlipHTML: string | null;
	/** True when this was a retry and the original record was returned. */
	readonly duplicate: boolean;
}

/** `selection` covers a changed, foreign, duplicate or oversized line alike: which one is not said. */
export type OrderProblem = "order" | "selection" | "unavailable";

/** Why nothing was stored, in terms the UI can act on. */
export type FailureKind = "conflict" | "tooLarge" | "unavailable";

export type WithdrawalFormState =
	| { readonly status: "idle" }
	| {
			readonly status: "invalid";
			readonly errors: Partial<Record<WithdrawalField, string>>;
			/** Messages for single item rows, by position in the posted list. */
			readonly rowErrors: Readonly<Record<number, string>>;
			/** First field to move focus to — the browser cannot know the server's order. */
			readonly focus: WithdrawalField;
	  }
	| { readonly status: "blocked"; readonly retryAfterSeconds: number }
	/**
	 * The chosen order or its lines could not be confirmed against the session, so nothing was
	 * sent. The customer decides what happens next; the form never turns into a manual one by itself.
	 */
	| { readonly status: "orderProblem"; readonly problem: OrderProblem }
	| { readonly status: "confirmationPending" }
	| { readonly status: "failed"; readonly kind: FailureKind }
	| { readonly status: "received"; readonly receipt: WithdrawalReceipt };

/**
 * Wording lives here, not in the validator.
 *
 * The validator emits stable codes so it can be tested and reused; turning a code into
 * a sentence is a presentation concern. These are field-level UI messages, not the
 * legal notice — that text is versioned separately and is pending review.
 */
const MESSAGES: Record<string, string> = {
	"customerName:required": "Zadajte meno a priezvisko.",
	"customerEmail:required": "Zadajte e-mailovú adresu.",
	"customerEmail:invalid": "Skontrolujte tvar e-mailovej adresy.",
	// Both phone errors say the field can simply be left out, because it can. Nobody
	// should lose a withdrawal to a formatting argument about an optional field.
	"customerPhone:invalid": "Telefónne číslo obsahuje neplatné znaky. Opravte ho alebo pole nechajte prázdne.",
	"customerPhone:tooLong":
		"Telefónne číslo môže mať najviac 32 znakov. Skráťte ho alebo pole nechajte prázdne.",
	"orderNumber:required": "Zadajte číslo objednávky alebo iné označenie zmluvy.",
	"scope:required": "Vyberte, či odstupujete od celej objednávky alebo od vybraných položiek.",
	"customerName:tooLong": "Meno môže mať najviac 120 znakov.",
	"customerEmail:tooLong": "E-mailová adresa môže mať najviac 254 znakov.",
	"orderNumber:tooLong": "Označenie zmluvy môže mať najviac 128 znakov. Podrobnosti uveďte v poznámke.",
	"items:required": "Uveďte aspoň jednu položku — názov tovaru a počet kusov.",
	"items:nameRequired": "Doplňte názov tovaru alebo riadok odstráňte.",
	"items:nameTooLong": "Názov tovaru môže mať najviac 300 znakov.",
	"items:skuTooLong": "Kód môže mať najviac 128 znakov.",
	"items:invalidQuantity": "Zadajte celý počet kusov od 1 do 999.",
	"items:unreadable": "Zoznam položiek sa nepodarilo prečítať. Skontrolujte ho a odošlite znova.",
	"items:tooMany": "Naraz je možné uviesť najviac 100 položiek.",
	"note:tooLong": "Poznámka je príliš dlhá.",
	"market:unsupportedMarket": "Tento formulár je zatiaľ dostupný len na slovenskom trhu.",
	"submissionId:invalid": "Formulár vypršal. Načítajte stránku znova a skúste to ešte raz.",
};

function messageFor(field: WithdrawalField, code: string): string {
	return MESSAGES[`${field}:${code}`] ?? "Skontrolujte prosím túto položku.";
}

/**
 * Payload's error codes, mapped to what the customer should do about it.
 *
 * The backend's own message text never reaches the page. It is written for an operator,
 * and echoing it would risk putting submitted values in front of whoever is looking at
 * the screen — including, on a shared machine, somebody who should not see them.
 *
 * Almost everything here is our bug rather than the customer's, so it collapses to the
 * same honest answer: the notice was not stored, here are the other ways to give it.
 * Two codes are worth distinguishing, because the customer can actually act on them.
 */
function failureKindFor(code: FormsErrorCode | null): FailureKind {
	switch (code) {
		// Same submissionId, different content: a stale tab re-posted after an edit.
		case "SUBMISSION_ID_CONFLICT":
			return "conflict";
		case "BODY_TOO_LARGE":
			return "tooLarge";
		case "INVALID_TIMESTAMP":
		case "STALE_TIMESTAMP":
		case "INVALID_SIGNATURE":
		case "INVALID_REQUEST":
		case "FORMS_AUTH_UNAVAILABLE":
		case "FORMS_INTERNAL_ERROR":
		default:
			return "unavailable";
	}
}

/** Order the fields appear in, so focus lands on the first problem the user can see. */
const FIELD_ORDER: readonly WithdrawalField[] = [
	"customerName",
	"customerEmail",
	"customerPhone",
	"orderNumber",
	"scope",
	"items",
	"note",
	"submissionId",
	"market",
];

function clientIp(headerBag: Headers): string {
	const forwarded = headerBag.get("x-forwarded-for");
	if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
	return headerBag.get("x-real-ip") ?? "unknown";
}

type PostedItem = { orderLineId: string | null; productName: string; sku: string | null; quantity: unknown };

/**
 * The posted rows as they were posted, or `null` when the field cannot be read.
 *
 * An unreadable list is an error to show, never an empty list: "no items" is a different notice.
 * The quantity stays exactly what arrived, so that "", "0" or "1.5" reach the validator as mistakes.
 */
function readItems(formData: FormData): PostedItem[] | null {
	const raw = formData.get("items");
	if (typeof raw !== "string") return null;
	if (raw.length > WITHDRAWAL_LIMITS.bodyBytes) return null;

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!Array.isArray(parsed)) return null;
	const items: PostedItem[] = [];
	for (const entry of parsed) {
		if (typeof entry !== "object" || entry === null) return null;
		const record = entry as Record<string, unknown>;
		items.push({
			orderLineId: typeof record.orderLineId === "string" ? record.orderLineId : null,
			productName: typeof record.productName === "string" ? record.productName : "",
			sku: typeof record.sku === "string" ? record.sku : null,
			quantity: record.quantity,
		});
	}
	return items;
}

/** One answer for a foreign, duplicate, changed or oversized line, so that none of them can be told apart. */
function orderProblemOf(problem: SelectionProblem): OrderProblem {
	if (problem === "unavailable") return "unavailable";
	return problem === "orderNotVerified" ? "order" : "selection";
}

/** The lines of one of the customer's own orders, read when they choose it. */
export async function loadWithdrawalOrderAction(
	channel: string,
	orderId: string,
): Promise<OwnedOrder | null> {
	if (REVERSE_MAP[channel] !== "sk" || typeof orderId !== "string" || orderId.length > 200) return null;
	if (!(await hasAuthSession())) return null;
	const loaded = await loadOwnedOrder(channel, orderId);
	return loaded.status === "ok" ? loaded.order : null;
}

/** A page of the customer's own orders, from the newest when there is no cursor. */
export async function loadWithdrawalOrderChoicesAction(
	channel: string,
	after: string | null,
): Promise<OwnedOrderChoices> {
	if (REVERSE_MAP[channel] !== "sk" || (typeof after === "string" ? after.length > 500 : after !== null)) {
		return { orders: [], next: null };
	}
	if (!(await hasAuthSession())) return { orders: [], next: null };
	return loadOwnedOrderChoices(channel, after);
}

export async function submitWithdrawalAction(
	channel: string,
	previous: WithdrawalFormState,
	formData: FormData,
): Promise<WithdrawalFormState> {
	if (REVERSE_MAP[channel] !== "sk") return { status: "failed", kind: "unavailable" };

	// No page offers this form any more: its contract states a collection the customer did not choose
	// (`withdrawalExperience`). A tab opened before that may still post here. A first notice from it is
	// refused before anything is sent. A repeat of one whose result was never known goes through, because
	// the same bytes under the same identity can only find or finish that one, and "not recorded" would
	// be a guess about it.
	if (previous?.status !== "confirmationPending" || missingFormsSettings().length > 0) {
		return { status: "failed", kind: "unavailable" };
	}

	// A field no human sees and no assistive technology announces. A filled one is a
	// bot, and it is dropped rather than answered — but as a *blocked* state, never as
	// a fake success, because a false positive here would silently swallow a real
	// notice from someone using an aggressive autofill extension.
	if ((formData.get("website") ?? "") !== "") {
		return { status: "blocked", retryAfterSeconds: 0 };
	}

	const headerBag = await headers();
	const email = String(formData.get("customerEmail") ?? "")
		.trim()
		.toLowerCase();

	// Two buckets, both generous. The limiter exists to stop a script, not a determined
	// customer retrying after a timeout — the alternative routes are shown on rejection
	// so a legal notice never dead-ends here.
	const ipCheck = checkRateLimit(`withdrawal:ip:${clientIp(headerBag)}`, {
		limit: 12,
		windowMs: 15 * 60 * 1000,
	});
	const emailCheck = email
		? checkRateLimit(`withdrawal:email:${email}`, { limit: 6, windowMs: 15 * 60 * 1000 })
		: ({ allowed: true } as const);

	if (!ipCheck.allowed || !emailCheck.allowed) {
		const retryAfterSeconds = Math.max(
			ipCheck.allowed ? 0 : ipCheck.retryAfterSeconds,
			emailCheck.allowed ? 0 : emailCheck.retryAfterSeconds,
		);
		console.warn("[withdrawal] rate-limited", JSON.stringify({ retryAfterSeconds }));
		return { status: "blocked", retryAfterSeconds };
	}

	const claimedItems = readItems(formData);
	if (claimedItems === null) {
		return {
			status: "invalid",
			errors: { items: messageFor("items", "unreadable") },
			rowErrors: {},
			focus: "items",
		};
	}
	const claimedOrderId = String(formData.get("saleorOrderId") ?? "").trim() || null;

	// Account mode. The session decides, not the form: a signed-in customer only ever gets their
	// own order back. A claim that cannot be confirmed stops here. Sending it as a manual notice
	// instead, which is what used to happen, would store something the customer did not confirm.
	let verified: Extract<VerifyOrderSelectionResult, { ok: true }>["value"] | null = null;
	if (claimedOrderId) {
		const selection = (await hasAuthSession())
			? await verifyOrderSelection({
					channel,
					claimedOrderId,
					claimedLines: formData.get("scope") === "selectedItems" ? claimedItems : [],
				})
			: ({ ok: false, problem: "unavailable" } as const);
		if (!selection.ok) {
			console.warn("[withdrawal] order-not-verified", JSON.stringify({ problem: selection.problem }));
			return { status: "orderProblem", problem: orderProblemOf(selection.problem) };
		}
		verified = selection.value;
	}

	// The server's own view of the order wins over anything that was posted. A manual notice
	// carries no internal id, whatever the request claimed.
	const orderNumber = verified ? verified.orderNumber : String(formData.get("orderNumber") ?? "");
	const items = verified
		? verified.lines.map((line) => ({
				orderLineId: line.id,
				productName: line.productName,
				sku: line.sku,
				quantity: line.quantity,
			}))
		: claimedItems.map((item) => ({ ...item, orderLineId: null }));

	const outcome = await submitWithdrawal(
		{
			submissionId: formData.get("submissionId"),
			source: verified ? "account" : "guest",
			market: WITHDRAWAL_MARKET,
			locale: WITHDRAWAL_LOCALE,
			name: formData.get("customerName"),
			email: formData.get("customerEmail"),
			phone: formData.get("customerPhone"),
			orderNumber,
			scope: formData.get("scope"),
			items,
			note: formData.get("note"),
		},
		{
			persist: submitWithdrawalToPayload,
			verifiedOrder: verified ? { saleorOrderId: verified.saleorOrderId, saleorCustomerId: null } : undefined,
			customerOrderItems: verified?.customerOrderItems,
		},
	);

	if (outcome.status === "invalid") {
		const errors: Partial<Record<WithdrawalField, string>> = {};
		const rowErrors: Record<number, string> = {};
		for (const error of outcome.errors) {
			const message = messageFor(error.field, error.code);
			if (error.row !== undefined) rowErrors[error.row] ??= message;
			errors[error.field] ??= message;
		}
		const focus = FIELD_ORDER.find((field) => errors[field]) ?? "customerName";
		return { status: "invalid", errors, rowErrors, focus };
	}

	// A refusal of THIS request says nothing about the one before it. While an earlier attempt with
	// the same id may have been stored, "we did not receive it" would be a guess.
	if (outcome.status === "notReceived" && previous.status === "confirmationPending") {
		console.error("[withdrawal] still-unverified", JSON.stringify({ code: outcome.code }));
		return { status: "confirmationPending" };
	}

	if (outcome.status === "notReceived") {
		// Validation/configuration or a definitive refusal happened before persistence.
		console.error(
			"[withdrawal] not-received",
			JSON.stringify({ reason: outcome.reason, code: outcome.code, detail: outcome.detail }),
		);
		return { status: "failed", kind: failureKindFor(outcome.code) };
	}

	if (outcome.status === "confirmationPending") {
		return { status: "confirmationPending" };
	}

	const { accepted } = outcome;

	return {
		status: "received",
		receipt: {
			submissionNumber: accepted.submissionNumber,
			printConfirmationHTML: accepted.printConfirmationHTML,
			parcelSlipHTML: accepted.parcelSlipHTML,
			duplicate: accepted.duplicate,
		},
	};
}
