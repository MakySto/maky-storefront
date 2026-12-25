/**
 * The status of an accepted withdrawal, as the CMS tells it (`withdrawal-case-v1`), and what a
 * customer may answer. Codes and facts only: every sentence the customer reads is written here in
 * the shop. Shared by the browser and the server, so nothing secret belongs into this file.
 */
export const CASE_CONTRACT = "withdrawal-case-v1";

export const CASE_STATUSES = [
	"received",
	"underReview",
	"returnExpected",
	"goodsReceived",
	"refundPending",
	"refunded",
	"rejected",
	"closed",
] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const CASE_NEXT = [
	"answerQuote",
	"contact",
	"handOver",
	"nothing",
	"sendGoods",
	"waitForBooking",
	"waitForCheck",
	"waitForGoods",
	"waitForRefund",
] as const;
export type CaseNext = (typeof CASE_NEXT)[number];

export const PICKUP_STATES = [
	"none",
	"requested",
	"quoted",
	"expired",
	"declined",
	"accepted",
	"booked",
] as const;
export type PickupState = (typeof PICKUP_STATES)[number];

export interface PickupQuote {
	readonly version: number;
	/** Names exactly these terms; an answer to any other terms is refused. */
	readonly digest: string;
	readonly amountMinor: number;
	readonly currency: string;
	readonly collectFrom: string;
	readonly collectTo: string;
	readonly validUntil: string;
	readonly terms: string;
	readonly decidedAt: string | null;
}

export interface WithdrawalCase {
	readonly submissionNumber: string;
	readonly orderNumber: string;
	readonly sentAt: string | null;
	readonly receivedAt: string;
	readonly updatedAt: string;
	readonly status: CaseStatus;
	readonly next: CaseNext;
	/** The last day to send the goods, `null` for an older notice without a proven time of sending. */
	readonly returnBy: string | null;
	readonly goods: {
		readonly receivedOn: string | null;
		readonly dispatchedOn: string | null;
		/** `quantity` is 0 when the customer did not say how many. */
		readonly lines: readonly {
			readonly name: string;
			readonly quantity: number;
			readonly received: number;
		}[];
	};
	readonly pickup: {
		readonly state: PickupState;
		/** Whether a question or an answer can be sent now. */
		readonly open: boolean;
		readonly quote: PickupQuote | null;
		readonly booking: {
			readonly carrier: string;
			readonly carrierReference: string;
			readonly collectOn: string;
		} | null;
	};
	/** Finished payments only. An empty list says that nothing is proven yet, never that it is zero. */
	readonly payments: readonly {
		readonly amountMinor: number;
		readonly currency: string;
		readonly paidAt: string;
	}[];
}

/** How this browser proves a case. The link itself is in a cookie that scripts cannot read. */
export type CaseProof =
	| { readonly kind: "attempt"; readonly reference: string }
	| { readonly kind: "account"; readonly orderId: string }
	| { readonly kind: "link" };

export type CaseAction =
	| {
			readonly type: "requestPickup";
			readonly address: { readonly street: string; readonly city: string; readonly zip: string };
			readonly phone: string | null;
			readonly note: string | null;
	  }
	| {
			readonly type: "decideQuote";
			readonly digest: string;
			readonly decision: "accepted" | "declined";
	  };

/** One answer of the customer. The same `requestId` is the same answer, however often it is sent. */
export interface CaseCommand {
	readonly requestId: string;
	readonly submissionNumber: string;
	readonly action: CaseAction;
}

export type CaseAnswer =
	| { readonly status: "ok"; readonly cases: readonly WithdrawalCase[] }
	/** The status is switched off. Everything about the notice itself keeps working. */
	| { readonly status: "off" }
	/** Nothing is proven. Says nothing about whether such a case exists. */
	| { readonly status: "denied" }
	/** The answer was refused: the offer or the case is different from what the customer saw. */
	| { readonly status: "changed" }
	| { readonly status: "invalid" }
	/** Not known. After an answer it can be stored; repeating the same one is safe. */
	| { readonly status: "unavailable" }
	| { readonly status: "blocked"; readonly retryAfterSeconds: number };

/** Asking for a link has one answer for everybody. */
export type CaseLinkAnswer =
	| Extract<CaseAnswer, { status: "off" | "invalid" | "unavailable" | "blocked" }>
	| {
			readonly status: "sent";
	  };

export const CASE_LIMITS = { street: 120, city: 80, zip: 6, phone: 32, note: 1_000 } as const;

export interface PickupDraft {
	readonly street: string;
	readonly city: string;
	readonly zip: string;
	readonly phone: string;
	readonly note: string;
}

const oneLine = (value: string): string => value.normalize("NFC").replace(/\s+/g, " ").trim();
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

/** The question about a pickup, or what is wrong with each field. */
export function readPickupDraft(
	draft: PickupDraft,
):
	| { readonly ok: true; readonly action: CaseAction }
	| { readonly ok: false; readonly problems: Partial<Record<keyof PickupDraft, string>> } {
	const street = oneLine(draft.street);
	const city = oneLine(draft.city);
	const zip = draft.zip.replace(/\s/g, "");
	const phone = oneLine(draft.phone);
	const note = draft.note.replace(/\r\n?/g, "\n").trim();
	const problems: Partial<Record<keyof PickupDraft, string>> = {};
	if (!street || street.length > CASE_LIMITS.street) problems.street = "Zadajte ulicu a číslo.";
	if (!city || city.length > CASE_LIMITS.city) problems.city = "Zadajte mesto alebo obec.";
	if (!/^\d{5}$/.test(zip)) problems.zip = "Zadajte päťmiestne slovenské PSČ.";
	if (phone && !/^\+?[\d\s()/-]{6,32}$/.test(phone)) {
		problems.phone = "Zadajte telefónne číslo, napríklad +421 900 123 456.";
	}
	if (note.length > CASE_LIMITS.note || CONTROL.test(note)) {
		problems.note = `Skráťte poznámku na najviac ${CASE_LIMITS.note} znakov.`;
	}
	if (Object.keys(problems).length > 0) return { ok: false, problems };
	return {
		ok: true,
		action: {
			type: "requestPickup",
			address: { street, city, zip },
			phone: phone || null,
			note: note || null,
		},
	};
}
