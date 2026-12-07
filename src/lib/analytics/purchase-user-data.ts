/**
 * Enhanced conversions for the purchase: the customer's e-mail and phone, hashed, and only with consent.
 *
 * Google Ads can attribute a purchase to an ad click it could not see through cookies when the
 * conversion carries the buyer's e-mail or phone. Plain text never enters `dataLayer`: it is hashed here,
 * in the browser, with SHA-256 after Google's normalisation, and sent as `sha256_email_address` /
 * `sha256_phone_number`, the names the Google tag takes pre-hashed values under
 * ("Set up enhanced conversions for web using the Google tag",
 * https://support.google.com/google-ads/answer/13258081).
 *
 * Only when the customer has granted `ad_user_data` in the cookie banner. The banner keeps its choice in
 * `localStorage["maky-consent"]` and the consent script applies it on every page before the tag manager
 * loads (`document-shell.tsx`), so that record is the consent the tags run under. No record, an
 * unreadable one or `denied`: no user data at all, not even hashed.
 */

import { readStoredConsent } from "@/lib/consent/stored-consent";

export interface PurchaseUserData {
	sha256_email_address?: string;
	sha256_phone_number?: string;
}

/** Whether the customer has granted `ad_user_data` (the banner's "marketing" choice). */
export function hasAdUserDataConsent(
	storage: Pick<Storage, "getItem"> | null,
	now: number = Date.now(),
): boolean {
	// The same rule as the banner and the consent script: a choice older than twelve months no longer counts.
	return readStoredConsent(storage, now)?.consent.ad_user_data === "granted";
}

/**
 * Google's normalisation of an e-mail before hashing: trimmed, lower case, and for gmail.com and
 * googlemail.com without the dots of the part before the @.
 */
export function normalizeEmail(email: string | null | undefined): string | null {
	const value = email?.trim().toLowerCase() ?? "";
	const at = value.lastIndexOf("@");
	if (at <= 0 || at === value.length - 1) return null;
	const local = value.slice(0, at);
	const domain = value.slice(at + 1);
	return domain === "gmail.com" || domain === "googlemail.com"
		? `${local.replace(/\./g, "")}@${domain}`
		: value;
}

/** E.164 (`+421900123456`), as Saleor stores a phone; anything that is not one is left out. */
export function normalizePhone(phone: string | null | undefined): string | null {
	const digits = (phone ?? "").replace(/[^\d+]/g, "");
	return /^\+[1-9]\d{6,14}$/.test(digits) ? digits : null;
}

async function sha256Hex(value: string): Promise<string> {
	const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The hashed user data, or null when there is no consent, nothing usable, or no Web Crypto. */
export async function purchaseUserData(
	contact: { email?: string | null; phone?: string | null },
	storage: Pick<Storage, "getItem"> | null,
): Promise<PurchaseUserData | null> {
	if (!hasAdUserDataConsent(storage)) return null;
	if (typeof crypto === "undefined" || !crypto.subtle) return null;

	const email = normalizeEmail(contact.email);
	const phone = normalizePhone(contact.phone);
	if (!email && !phone) return null;

	try {
		const data: PurchaseUserData = {};
		if (email) data.sha256_email_address = await sha256Hex(email);
		if (phone) data.sha256_phone_number = await sha256Hex(phone);
		return data;
	} catch {
		return null;
	}
}
