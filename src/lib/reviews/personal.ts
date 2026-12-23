/**
 * A friendly warning before somebody publishes more about themselves than they meant to. It never blocks and
 * never changes the text: a person checks every text before it is published, and the CMS has its own rules.
 */

export type PersonalDetail = "phone" | "email" | "plate" | "vin" | "link";

const PATTERNS: readonly (readonly [PersonalDetail, RegExp])[] = [
	["email", /[^\s@]+@[^\s@]+\.[a-z]{2,}/i],
	["link", /(?:https?:\/\/|www\.)\S+/i],
	["vin", /\b(?=[A-HJ-NPR-Z0-9]*\d)(?=[A-HJ-NPR-Z0-9]*[A-HJ-NPR-Z])[A-HJ-NPR-Z0-9]{17}\b/i],
	["phone", /(?:\+|\b00)\d{1,3}[\s\d/.-]{7,}\d|\b0\d{2,3}[\s/.-]?\d{3}[\s/.-]?\d{3}\b/],
	// The Slovak plate in both forms: BA 123AB and the new AA 123 BC.
	["plate", /\b[A-Z]{2}[\s-]?\d{3}[\s-]?[A-Z]{2}\b/],
];

export const personalDetails = (text: string): PersonalDetail[] =>
	PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([kind]) => kind);

/** "Peter Kováč": two whole words, each with a capital. "Peter K." is what we suggest. */
export const looksLikeFullName = (signature: string): boolean =>
	/^\p{Lu}\p{Ll}{2,}\s+\p{Lu}\p{Ll}{2,}$/u.test(signature.trim());
