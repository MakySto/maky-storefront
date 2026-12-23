import {
	WITHDRAWAL_LIMITS,
	WITHDRAWAL_LOCALE,
	WITHDRAWAL_MARKET,
	withdrawalCustomerStatement,
	type WithdrawalCustomerOrderItem,
	type WithdrawalItem,
	type WithdrawalScope,
	type WithdrawalSource,
} from "../contract";
import { type CaseCommand, type CaseProof } from "../case/case";
import { type ManualRow, type ManualRowProblem } from "../selection";
import { clean, cleanMultiline, EMAIL_RE, normalizeWithdrawalPhone } from "../validate";

/**
 * The `returns-v3` withdrawal notice: the declaration and nothing else.
 *
 * Contract: `docs/contracts/withdrawal-notice-v3` in maky-cms, vendored in
 * `src/lib/forms/__fixtures__/withdrawal-notice-v3`. Transport of the goods, its price and the
 * refund are agreed after the notice is accepted, so no field here mentions them.
 *
 * This module is shared by the browser and the server. The browser uses it to point at a mistake
 * early; the server composes the notice and is the only one whose answer counts.
 */

/** Names the Slovak text shown with the V3 declaration. It changes together with that text. */
export const NOTICE_LEGAL_VERSION = "withdrawal-sk-v3";
export const NOTICE_PRIVACY_VERSION = "privacy-sk-v1";

export interface NoticeContact {
	readonly name: string;
	readonly email: string;
	readonly phone: string;
	readonly note: string;
}

export type NoticeOrderClaim =
	/** An order of the session. The ids are a claim the server verifies before every use. */
	| {
			readonly kind: "verified";
			readonly orderId: string;
			readonly lines: readonly { readonly orderLineId: string; readonly quantity: string }[];
	  }
	/** Whatever the customer knows about the purchase: `4821`, `ORD-4821` or a description. */
	| { readonly kind: "manual"; readonly identification: string; readonly rows: readonly ManualRow[] };

/** What the browser proposes. Everything is exactly as typed. */
export interface NoticeDraft {
	readonly contact: NoticeContact;
	readonly order: NoticeOrderClaim;
	readonly scope: WithdrawalScope | "";
	/** The field no person sees. */
	readonly website: string;
}

/** The composed notice, before it has an identity and a sending time. */
export interface NoticeContent {
	readonly source: WithdrawalSource;
	readonly customer: { readonly name: string; readonly email: string; readonly phone: string | null };
	readonly contract: {
		readonly orderNumber: string;
		readonly saleorOrderId: string | null;
		readonly saleorCustomerId: string | null;
	};
	readonly scope: WithdrawalScope;
	readonly items: readonly WithdrawalItem[];
	readonly customerOrderItems: readonly WithdrawalCustomerOrderItem[];
	readonly customerStatement: string;
	readonly note: string | null;
	readonly legalNoticeVersion: string;
	readonly privacyNoticeVersion: string;
}

/**
 * The exact body, in the key order of the contract. Serialised once: these bytes are what the
 * customer confirmed, what is signed and what every later repetition sends again.
 */
export function serializeNotice(content: NoticeContent, submissionId: string, noticeSentAt: string): string {
	return JSON.stringify({
		submissionId,
		experienceVersion: "returns-v3",
		source: content.source,
		market: WITHDRAWAL_MARKET,
		locale: WITHDRAWAL_LOCALE,
		customer: content.customer,
		contract: content.contract,
		scope: content.scope,
		items: content.items,
		customerOrderItems: content.customerOrderItems,
		customerStatement: content.customerStatement,
		noticeSentAt,
		note: content.note,
		legalNoticeVersion: content.legalNoticeVersion,
		privacyNoticeVersion: content.privacyNoticeVersion,
	});
}

/** An order number reads as "k objednávke 4821"; a description cannot stand in that sentence. */
export function noticeStatement(identification: string, scope: WithdrawalScope): string {
	if (/^(ORD-)?\d+$/i.test(identification)) return withdrawalCustomerStatement(identification, scope);
	const range = scope === "wholeOrder" ? "v celom rozsahu" : "v rozsahu uvedených položiek";
	return `Odstupujem od zmluvy ${range}. Označenie zmluvy: ${identification}`;
}

const codePoints = (value: string): number => [...value].length;

/** Characters the contract refuses and no customer types on purpose. The review shows the result. */
const wellFormed = (value: string): string => value.replace(/\p{Surrogate}/gu, "\ufffd");
export const noticeLine = (value: string): string => wellFormed(clean(value.replace(/[\u2028\u2029]/g, " ")));
export const noticeText = (value: string): string =>
	wellFormed(cleanMultiline(value.replace(/[\u2028\u2029]/g, "\n")));

export type ContactField = "name" | "email" | "phone" | "orderNumber" | "note";
export type ContactProblems = Partial<Record<ContactField, string>>;

/** `identification` is `null` for an order of the session, which names itself. */
export function contactProblems(contact: NoticeContact, identification: string | null): ContactProblems {
	const problems: ContactProblems = {};

	const name = noticeLine(contact.name);
	if (name === "") problems.name = "Zadajte meno a priezvisko.";
	else if (codePoints(name) > WITHDRAWAL_LIMITS.name) {
		problems.name = `Meno môže mať najviac ${WITHDRAWAL_LIMITS.name} znakov.`;
	}

	const email = noticeLine(contact.email);
	if (email === "") problems.email = "Zadajte e-mailovú adresu.";
	else if (codePoints(email) > WITHDRAWAL_LIMITS.email) {
		problems.email = `E-mailová adresa môže mať najviac ${WITHDRAWAL_LIMITS.email} znakov.`;
	} else if (!EMAIL_RE.test(email)) {
		problems.email = "Skontrolujte tvar e-mailovej adresy, napríklad meno@domena.sk.";
	}

	const phone = normalizeWithdrawalPhone(contact.phone);
	if (!phone.ok) {
		problems.phone =
			phone.code === "tooLong"
				? `Telefón môže mať najviac ${WITHDRAWAL_LIMITS.phoneCodePoints} znakov. Skráťte ho alebo vymažte.`
				: "Telefón obsahuje neplatné znaky. Opravte ho alebo vymažte.";
	}

	if (identification !== null) {
		const value = noticeLine(identification);
		if (value === "") problems.orderNumber = "Zadajte číslo objednávky alebo opíšte nákup.";
		else if (codePoints(value) > WITHDRAWAL_LIMITS.orderNumber) {
			problems.orderNumber = `Označenie môže mať najviac ${WITHDRAWAL_LIMITS.orderNumber} znakov. Podrobnosti napíšte do poznámky.`;
		}
	}

	if (codePoints(noticeText(contact.note)) > WITHDRAWAL_LIMITS.note) {
		problems.note = "Poznámka môže mať najviac 2 000 znakov.";
	}
	return problems;
}

export const TOO_MANY_ITEMS =
	"Naraz je možné uviesť najviac 100 položiek. Vyberte celú objednávku alebo zvyšok uveďte v ďalšom oznámení.";

/** What the customer checks before confirming, taken from the composed notice and nothing else. */
export interface NoticeReview {
	readonly orderNumber: string;
	/** True for an order of the session. A typed one is accepted without saying whether it exists. */
	readonly verified: boolean;
	readonly customer: NoticeContent["customer"];
	readonly scope: WithdrawalScope;
	readonly items: readonly Pick<WithdrawalItem, "productName" | "quantity" | "sku">[];
	readonly overview: readonly WithdrawalCustomerOrderItem[];
	/** The order has more lines than a notice can carry; the whole order is still what it covers. */
	readonly overviewOmitted: boolean;
	readonly statement: string;
	readonly note: string | null;
}

export type OrderProblem = "order" | "selection" | "unavailable";

export type PrepareResult =
	| {
			readonly status: "review";
			readonly review: NoticeReview;
			/** Sealed by the server. The browser can only hand it back or drop it. */
			readonly token: string;
			/** Names this attempt within the tab. It opens nothing without the browser's own cookie. */
			readonly reference: string;
	  }
	| {
			readonly status: "invalid";
			readonly contact: ContactProblems;
			readonly rows: Readonly<Record<string, ManualRowProblem>>;
			readonly lines: Readonly<Record<string, string>>;
			readonly items?: string;
			readonly scope?: string;
	  }
	| { readonly status: "orderProblem"; readonly problem: OrderProblem }
	| { readonly status: "tooLarge" }
	| { readonly status: "honeypot" }
	| { readonly status: "blocked"; readonly retryAfterSeconds: number }
	| { readonly status: "off" };

export type CustomerEmailStatus = "failed" | "pending" | "sent" | "unknown";

export interface NoticeReceipt {
	readonly submissionNumber: string;
	readonly noticeSentAt: string;
	readonly printConfirmationHTML: string;
	readonly parcelSlipHTML: string | null;
	readonly customerEmailStatus: CustomerEmailStatus;
	/** True when the notice had already been stored before this answer. */
	readonly duplicate: boolean;
}

/** The outcome of a confirmed attempt. Each one says only what has been proven. */
export type AttemptResult =
	| { readonly status: "received"; readonly receipt: NoticeReceipt }
	/** Stored, its confirmation is not ready yet. */
	| { readonly status: "stored" }
	/**
	 * Nobody knows whether it was stored. `kept` says that this server has the confirmed notice and goes
	 * on finishing it; without it nothing of the kind may be promised.
	 */
	| { readonly status: "uncertain"; readonly kept?: true }
	/** The CMS says it has no such notice. The original can still be sent. */
	| { readonly status: "missing" }
	/** This identity already holds a different notice. */
	| { readonly status: "conflict" }
	| { readonly status: "blocked"; readonly retryAfterSeconds: number };

export type ConfirmResult =
	| AttemptResult
	/** Proven: this was the first and only attempt and it was refused before any write. */
	| { readonly status: "notStored" }
	/** The review no longer matches what would be sent. Nothing was sent. */
	| { readonly status: "reviewAgain"; readonly reason: "changed" | "expired" }
	| { readonly status: "orderProblem"; readonly problem: OrderProblem }
	| { readonly status: "sessionLost" }
	| { readonly status: "identityChanged" }
	| { readonly status: "off" };

export type RecoverResult =
	| AttemptResult
	/** This server knows no attempt of that name: it never arrived here, or its time has passed. */
	| { readonly status: "noAttempt" }
	/** The attempt belongs to another sign-in or another browser. */
	| { readonly status: "denied"; readonly signIn: boolean };

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const hasStrings = <K extends string>(
	value: unknown,
	...keys: K[]
): value is Record<string, unknown> & Record<K, string> =>
	isRecord(value) && keys.every((key) => typeof value[key] === "string");

/**
 * The draft a server action received, or `null` when it is not one. Shape only: a wrong value stays
 * exactly as it came, so that the customer sees it marked instead of quietly corrected.
 */
export function readNoticeDraft(input: unknown): NoticeDraft | null {
	if (!hasStrings(input, "scope", "website")) return null;
	const { contact, order, scope, website } = input;
	if (scope !== "" && scope !== "wholeOrder" && scope !== "selectedItems") return null;
	if (!hasStrings(contact, "name", "email", "phone", "note")) return null;
	const { name, email, phone, note } = contact;

	let claim: NoticeOrderClaim;
	if (!isRecord(order)) return null;
	if (order.kind === "verified") {
		if (!hasStrings(order, "orderId") || order.orderId.length > 200 || !Array.isArray(order.lines))
			return null;
		const lines = order.lines as unknown[];
		if (!lines.every((line) => hasStrings(line, "orderLineId", "quantity"))) return null;
		claim = {
			kind: "verified",
			orderId: order.orderId,
			lines: (lines as { orderLineId: string; quantity: string }[]).map(({ orderLineId, quantity }) => ({
				orderLineId,
				quantity,
			})),
		};
	} else if (order.kind === "manual") {
		if (!hasStrings(order, "identification") || !Array.isArray(order.rows)) return null;
		const rows = order.rows as unknown[];
		if (!rows.every((row) => hasStrings(row, "key", "productName", "quantity", "sku"))) return null;
		claim = {
			kind: "manual",
			identification: order.identification,
			rows: (rows as ManualRow[]).map((row) => ({
				key: row.key,
				productName: row.productName,
				quantity: row.quantity,
				sku: row.sku,
			})),
		};
	} else return null;

	return { contact: { name, email, phone, note }, order: claim, scope, website };
}

/* ---------- what the form asks the shop for ---------- */

/** Its presence is what makes a browser ask before it lets another site send the request. */
export const NOTICE_REQUEST_HEADER = "x-maky-withdrawal";

export type NoticeRequest =
	| { readonly ask: "review"; readonly draft: NoticeDraft }
	| { readonly ask: "confirm"; readonly token: string }
	| { readonly ask: "check" | "complete"; readonly reference: string }
	| { readonly ask: "order"; readonly orderId: string }
	| { readonly ask: "orders"; readonly after: string | null }
	/** What follows an accepted notice (`case/case.ts`). */
	| { readonly ask: "case"; readonly proof: CaseProof; readonly command: CaseCommand | null }
	| { readonly ask: "openCase"; readonly token: string }
	| { readonly ask: "caseLink"; readonly number: string; readonly email: string };
