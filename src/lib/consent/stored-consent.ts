/**
 * The customer's cookie choice as the banner keeps it (`ui/components/cookie-consent.tsx`), and how long it counts.
 *
 * The Slovak regulator (Úrad pre reguláciu elektronických komunikácií a poštových služieb, with the data protection
 * office) treats a consent as valid for a reasonable twelve months, and asks that a refusal is not asked about again
 * for at least twelve months either. So a choice counts for twelve months from when it was made: after that the
 * banner asks again, with nothing pre-selected, and until the customer answers every purpose is denied again, as on a
 * first visit. The consent script (`document-shell.tsx`) and the hashed user data of a purchase
 * (`lib/analytics/purchase-user-data.ts`) read the record through the same rule.
 */

export const CONSENT_STORAGE_KEY = "maky-consent";

/** Twelve months, as a number of milliseconds the consent script can carry inline. */
export const CONSENT_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

export type ConsentValue = "granted" | "denied";

export interface StoredConsent {
	v: number;
	ts: number;
	consent: {
		analytics_storage: ConsentValue;
		ad_storage: ConsentValue;
		ad_user_data: ConsentValue;
		ad_personalization: ConsentValue;
		personalization_storage: ConsentValue;
	};
}

/** Whether a choice made at `ts` still counts at `now`. A record without a time does not. */
export function isConsentCurrent(ts: unknown, now: number = Date.now()): boolean {
	return typeof ts === "number" && Number.isFinite(ts) && now - ts < CONSENT_MAX_AGE_MS;
}

/**
 * The stored choice while it counts, or null: nothing stored, a record that does not parse, one without a time, or
 * one older than twelve months.
 */
export function readStoredConsent(
	storage: Pick<Storage, "getItem"> | null,
	now: number = Date.now(),
): StoredConsent | null {
	try {
		const raw = storage?.getItem(CONSENT_STORAGE_KEY);
		if (!raw) return null;
		const saved = JSON.parse(raw) as Partial<StoredConsent> | null;
		if (!saved || typeof saved.consent !== "object" || saved.consent === null) return null;
		return isConsentCurrent(saved.ts, now) ? (saved as StoredConsent) : null;
	} catch {
		return null;
	}
}

/** What the banner's switches show: analytics and marketing, each on only where the stored choice granted it. */
export interface ConsentToggles {
	analytics: boolean;
	marketing: boolean;
}

/**
 * The switches for a stored choice. Nothing stored (or a choice that no longer counts) is both off, as on a first visit.
 * The settings panel is drawn from this every time it opens, so it never shows a state other than the one that is kept.
 */
export function togglesFromStored(saved: StoredConsent | null): ConsentToggles {
	return {
		analytics: saved?.consent?.analytics_storage === "granted",
		marketing: saved?.consent?.ad_storage === "granted",
	};
}

/** The consent signals one analytics switch and one marketing switch stand for. */
export function consentFromToggles({ analytics, marketing }: ConsentToggles): StoredConsent["consent"] {
	const a: ConsentValue = analytics ? "granted" : "denied";
	const m: ConsentValue = marketing ? "granted" : "denied";
	return {
		analytics_storage: a,
		ad_storage: m,
		ad_user_data: m,
		ad_personalization: m,
		personalization_storage: m,
	};
}
