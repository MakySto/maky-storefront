/**
 * The newsletter consent a customer gives in the checkout's first step.
 *
 * It is kept as a record in the checkout's public metadata (`updateNewsletterConsentAction`), and Saleor copies
 * that onto the order, where it is the proof of the consent: value, server time, form, market, language.
 *
 * Until 2026-12-14 the box started empty on every visit of the step and only a ticked box was written. A customer
 * who ticked it, went on, came back and saw it empty had every reason to think nothing was recorded, and one who
 * unticked it had no way to take the consent back: the record went on saying yes. Now the box shows what the
 * checkout holds, and a change either way is written.
 */

/** The metadata key of the record. */
export const NEWSLETTER_CONSENT_KEY = "newsletter_consent";

/** Whether the checkout holds a consent that stands. Anything unreadable is no consent. */
export function recordedNewsletterConsent(raw: string | null | undefined): boolean {
	if (!raw) return false;
	try {
		const record: unknown = JSON.parse(raw);
		return (
			typeof record === "object" && record !== null && (record as { consent?: unknown }).consent === true
		);
	} catch {
		return false;
	}
}

/**
 * What to write when the step is saved: the customer's choice when it differs from the record, `null` when the
 * record already says it. A consent that stands is not written again, so its time stays the time it was given.
 */
export function newsletterConsentToRecord(recorded: boolean, chosen: boolean): boolean | null {
	return recorded === chosen ? null : chosen;
}
