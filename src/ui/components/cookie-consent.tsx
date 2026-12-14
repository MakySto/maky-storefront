"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import {
	CONSENT_STORAGE_KEY,
	consentFromToggles,
	readStoredConsent,
	togglesFromStored,
	type StoredConsent,
} from "@/lib/consent/stored-consent";

function readSaved(): StoredConsent | null {
	try {
		return readStoredConsent(localStorage);
	} catch {
		return null;
	}
}

export function CookieConsent() {
	const t = useTranslations("cookieConsent");
	const [visible, setVisible] = useState(false);
	const [showSettings, setShowSettings] = useState(false);
	const [analytics, setAnalytics] = useState(false);
	const [marketing, setMarketing] = useState(false);

	useEffect(() => {
		// A choice older than twelve months no longer counts (`lib/consent/stored-consent.ts`): the banner asks again,
		// with nothing switched on.
		const saved = readSaved();

		// Client-only mount: read persisted consent once and set the initial UI state.
		// SSR-safe (server renders nothing; the banner/toggles are decided after mount) — the
		// single intentional render on mount is why the set-state-in-effect rule is scoped off here.
		/* eslint-disable react-hooks/set-state-in-effect */
		if (!saved) {
			setVisible(true);
		} else {
			const toggles = togglesFromStored(saved);
			setAnalytics(toggles.analytics);
			setMarketing(toggles.marketing);
		}
		/* eslint-enable react-hooks/set-state-in-effect */

		const open = () => {
			// The switches show the choice that is kept, read again now: opened from the footer after a choice was made
			// on this page, they would otherwise show what the panel held before it.
			const toggles = togglesFromStored(readSaved());
			setAnalytics(toggles.analytics);
			setMarketing(toggles.marketing);
			setShowSettings(true);
			setVisible(true);
		};
		window.addEventListener("maky:open-consent", open);
		return () => window.removeEventListener("maky:open-consent", open);
	}, []);

	function persistAndApply(nextAnalytics: boolean, nextMarketing: boolean) {
		const consent = consentFromToggles({ analytics: nextAnalytics, marketing: nextMarketing });
		// What is kept is what the switches show next time, whichever button kept it.
		setAnalytics(nextAnalytics);
		setMarketing(nextMarketing);
		try {
			localStorage.setItem(
				CONSENT_STORAGE_KEY,
				JSON.stringify({ v: 1, ts: Date.now(), consent } satisfies StoredConsent),
			);
		} catch {
			// localStorage nedostupné – ticho ignoruj
		}

		const w = window as unknown as { gtag?: (...args: unknown[]) => void; dataLayer?: unknown[] };
		if (typeof w.gtag === "function") {
			w.gtag("consent", "update", consent);
			// A consent update is a command, not an event: no GTM trigger fires on it. This event lets a tag
			// that waits for consent (a remarketing or Ads tag) fire on the page where consent was given,
			// not only from the next page on. It carries the new state, nothing about the visitor.
			w.dataLayer = w.dataLayer || [];
			w.dataLayer.push({ event: "consent_update", consent });
		}

		setVisible(false);
		setShowSettings(false);
	}

	if (!visible) return null;

	const acceptAll = () => persistAndApply(true, true);
	const rejectAll = () => persistAndApply(false, false);
	const savePrefs = () => persistAndApply(analytics, marketing);

	const btnAccept =
		"inline-flex h-11 items-center justify-center rounded-sm bg-copper-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-copper-700";
	const btnSecondary =
		"inline-flex h-11 items-center justify-center rounded-sm border border-sand-300 bg-white px-5 text-sm font-semibold text-gray-900 transition-colors hover:bg-sand-100";

	return (
		<div
			role="dialog"
			aria-label={t("manageTitle")}
			className="border-sand-300 fixed inset-x-0 bottom-0 z-[var(--z-consent)] flex max-h-dvh flex-col border-t bg-white/95 shadow-[0_-4px_24px_rgba(0,0,0,0.07)] backdrop-blur-sm print:hidden"
		>
			{/* The panel never grows past the screen: on a phone held sideways the settings scroll inside it and the
			    buttons stay in reach. */}
			<div className="mx-auto flex min-h-0 w-full max-w-7xl flex-col px-4 py-4 sm:px-6 lg:px-8">
				{!showSettings ? (
					<div className="flex min-h-0 flex-col gap-4 overflow-y-auto lg:flex-row lg:items-center lg:justify-between">
						<div className="lg:max-w-2xl">
							<p className="text-sm font-semibold text-gray-900">{t("title")}</p>
							<p className="mt-1 text-sm leading-relaxed text-gray-600">{t("description")}</p>
						</div>
						<div className="flex flex-wrap items-center gap-2 sm:gap-3">
							<button
								type="button"
								onClick={() => setShowSettings(true)}
								className="text-sm font-medium text-gray-600 underline underline-offset-2 transition-colors hover:text-gray-900"
							>
								{t("settings")}
							</button>
							<button type="button" onClick={rejectAll} className={btnSecondary}>
								{t("rejectAll")}
							</button>
							<button type="button" onClick={acceptAll} className={btnAccept}>
								{t("acceptAll")}
							</button>
						</div>
					</div>
				) : (
					<div className="flex min-h-0 flex-col">
						<p className="mb-3 text-sm font-semibold text-gray-900">{t("manageTitle")}</p>
						<div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain">
							<div className="border-sand-200 bg-sand-50 flex items-start justify-between gap-4 rounded-sm border p-3">
								<div>
									<p className="text-sm font-medium text-gray-900">{t("necessary")}</p>
									<p className="mt-0.5 text-xs leading-relaxed text-gray-600">{t("necessaryDesc")}</p>
								</div>
								<span className="text-forest-600 shrink-0 pt-0.5 text-xs font-medium">{t("alwaysOn")}</span>
							</div>

							<div className="border-sand-200 flex items-start justify-between gap-4 rounded-sm border p-3">
								<div>
									<p className="text-sm font-medium text-gray-900">{t("analytics")}</p>
									<p className="mt-0.5 text-xs leading-relaxed text-gray-600">{t("analyticsDesc")}</p>
								</div>
								<ConsentToggle checked={analytics} onChange={setAnalytics} label={t("analytics")} />
							</div>

							<div className="border-sand-200 flex items-start justify-between gap-4 rounded-sm border p-3">
								<div>
									<p className="text-sm font-medium text-gray-900">{t("marketing")}</p>
									<p className="mt-0.5 text-xs leading-relaxed text-gray-600">{t("marketingDesc")}</p>
								</div>
								<ConsentToggle checked={marketing} onChange={setMarketing} label={t("marketing")} />
							</div>
						</div>

						<div className="mt-4 flex shrink-0 flex-wrap items-center justify-end gap-2 sm:gap-3">
							<button type="button" onClick={rejectAll} className={btnSecondary}>
								{t("rejectAll")}
							</button>
							<button type="button" onClick={savePrefs} className={btnSecondary}>
								{t("savePreferences")}
							</button>
							<button type="button" onClick={acceptAll} className={btnAccept}>
								{t("acceptAll")}
							</button>
						</div>
					</div>
				)}
			</div>
		</div>
	);
}

function ConsentToggle({
	checked,
	onChange,
	label,
}: {
	checked: boolean;
	onChange: (next: boolean) => void;
	label: string;
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			onClick={() => onChange(!checked)}
			className="flex h-11 w-14 shrink-0 items-center justify-center"
		>
			<span
				className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
					checked ? "bg-copper-600" : "bg-sand-400"
				}`}
			>
				<span
					className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
						checked ? "translate-x-6" : "translate-x-1"
					}`}
				/>
			</span>
		</button>
	);
}
