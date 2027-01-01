import {
	invitationEmail,
	readInvitationChoice,
	type ReviewInvitationChoice,
} from "@/checkout/lib/review-invitation";

/**
 * Where the browser keeps the choice between the first step and the order.
 *
 * Each tab orders with the choice it showed (`sessionStorage` survives the way to the bank and back). One thing
 * is shared between tabs: the last "no" for a checkout. A tab that still holds an older "yes" then has none.
 * Without storage the choice lives as long as the page; after that it is unknown, and unknown invites nobody.
 */
const KEY = "maky:review-invitation";

interface Stored extends ReviewInvitationChoice {
	readonly checkoutId: string;
	readonly at: number;
}

let held: Stored | null = null;

function read(storage: () => Storage, checkoutId: string): Stored | null {
	try {
		const stored = JSON.parse(storage().getItem(KEY) ?? "null") as Partial<Stored> | null;
		const choice = readInvitationChoice(stored);
		return choice && stored?.checkoutId === checkoutId && typeof stored.at === "number"
			? { ...choice, checkoutId, at: stored.at }
			: null;
	} catch {
		return null;
	}
}

function write(storage: () => Storage, value: Stored): void {
	try {
		storage().setItem(KEY, JSON.stringify(value));
	} catch {
		// Private browsing or a full storage: `held` still has it for this page.
	}
}

const ofTab = () => window.sessionStorage;
const ofBrowser = () => window.localStorage;

export function rememberInvitationChoice(
	checkoutId: string,
	{ state, notice, email }: ReviewInvitationChoice,
	at: number = Date.now(),
): void {
	held = { state, notice, email: invitationEmail(email), checkoutId, at };
	write(ofTab, held);
	// The address stays in the tab. What tabs share is only that and when the customer decided.
	write(ofBrowser, { ...held, email: "" });
}

/** The choice this tab may order with, or `null`. */
export function invitationChoiceFor(checkoutId: string): ReviewInvitationChoice | null {
	const own = held?.checkoutId === checkoutId ? held : read(ofTab, checkoutId);
	if (!own) return null;
	const { state, notice, email, at } = own;
	const last = read(ofBrowser, checkoutId);
	return { state: last && last.at > at && last.state === "no" ? "no" : state, notice, email };
}

/** For tests: a page that was loaded again. */
export function forgetHeldChoice(): void {
	held = null;
}
