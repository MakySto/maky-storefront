import { describe, expect, it } from "vitest";

import {
	CONSENT_MAX_AGE_MS,
	CONSENT_STORAGE_KEY,
	consentFromToggles,
	readStoredConsent,
	togglesFromStored,
} from "./stored-consent";

const NOW = Date.UTC(2026, 11, 14);

function storageWith(toggles: { analytics: boolean; marketing: boolean }, ts: number) {
	const record = { v: 1, ts, consent: consentFromToggles(toggles) };
	return { getItem: (key: string) => (key === CONSENT_STORAGE_KEY ? JSON.stringify(record) : null) };
}

describe("the switches of the cookie settings", () => {
	it("are both off when nothing is stored", () => {
		expect(togglesFromStored(null)).toEqual({ analytics: false, marketing: false });
		expect(togglesFromStored(readStoredConsent({ getItem: () => null }, NOW))).toEqual({
			analytics: false,
			marketing: false,
		});
	});

	it("show exactly what was stored, each purpose on its own", () => {
		for (const toggles of [
			{ analytics: true, marketing: false },
			{ analytics: false, marketing: true },
			{ analytics: true, marketing: true },
			{ analytics: false, marketing: false },
		]) {
			const saved = readStoredConsent(storageWith(toggles, NOW), NOW);
			expect(togglesFromStored(saved)).toEqual(toggles);
		}
	});

	it("are off again once a stored choice is older than twelve months", () => {
		const old = storageWith({ analytics: true, marketing: true }, NOW - CONSENT_MAX_AGE_MS - 1);
		expect(togglesFromStored(readStoredConsent(old, NOW))).toEqual({ analytics: false, marketing: false });
	});

	it("turn into the same five signals that were stored", () => {
		expect(consentFromToggles({ analytics: true, marketing: false })).toEqual({
			analytics_storage: "granted",
			ad_storage: "denied",
			ad_user_data: "denied",
			ad_personalization: "denied",
			personalization_storage: "denied",
		});
	});
});
