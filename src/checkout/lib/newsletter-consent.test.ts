import { describe, expect, it } from "vitest";

import { newsletterConsentToRecord, recordedNewsletterConsent } from "./newsletter-consent";

const record = (consent: unknown) =>
	JSON.stringify({ consent, at: "2026-12-14T08:00:00.000Z", source: "checkout-information-step" });

describe("recordedNewsletterConsent", () => {
	it("reads a consent that stands", () => {
		expect(recordedNewsletterConsent(record(true))).toBe(true);
	});

	it("reads a consent that was taken back as none", () => {
		expect(recordedNewsletterConsent(record(false))).toBe(false);
	});

	it("takes a checkout without a record, and a record it cannot read, as no consent", () => {
		expect(recordedNewsletterConsent(null)).toBe(false);
		expect(recordedNewsletterConsent(undefined)).toBe(false);
		expect(recordedNewsletterConsent("")).toBe(false);
		expect(recordedNewsletterConsent("true")).toBe(false);
		expect(recordedNewsletterConsent("{not json")).toBe(false);
		expect(recordedNewsletterConsent(record("yes"))).toBe(false);
	});
});

describe("newsletterConsentToRecord", () => {
	it("writes a consent that is new", () => {
		expect(newsletterConsentToRecord(false, true)).toBe(true);
	});

	it("writes a consent that is taken back", () => {
		expect(newsletterConsentToRecord(true, false)).toBe(false);
	});

	it("writes nothing when the record already says it, so the time of the consent stays", () => {
		expect(newsletterConsentToRecord(true, true)).toBeNull();
		expect(newsletterConsentToRecord(false, false)).toBeNull();
	});
});
