"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";

import {
	CONSENT_BAR_ATTRIBUTE,
	CONSENT_BAR_FIRST_PAINT,
	CONSENT_CHOICE_ATTRIBUTE,
	takeEarlyConsentChoice,
	type EarlyConsentChoice,
} from "@/lib/consent/first-paint";
import {
	CONSENT_STORAGE_KEY,
	consentFromToggles,
	readStoredConsent,
	togglesFromStored,
	type ConsentToggles,
	type StoredConsent,
} from "@/lib/consent/stored-consent";
import { cn } from "@/lib/utils";

/**
 * Whether "Prijať všetko" is drawn heavier than "Odmietnuť všetko". It is, as before: the owner's choice on the
 * decision card of 2026-12-14, made knowing that the Slovak regulator's opinion on cookies recommends that neither
 * answer is made to stand out (a recommendation; both answers are on the same layer, the same size, side by side).
 * One place, so a different decision is one word.
 */
const ACCEPT_STANDS_OUT: boolean = true;

/** What a control of the bar means to a tap that comes before the component works (`lib/consent/first-paint.ts`). */
function choice(value: EarlyConsentChoice) {
	return { [CONSENT_CHOICE_ATTRIBUTE]: value };
}

/** Keep the cart action reachable while the first-visit notice wraps or changes language. */
function reserveConsentSpace(bar: HTMLDivElement | null) {
	if (!bar || typeof ResizeObserver === "undefined") return;
	const root = document.documentElement;
	const measure = () => root.style.setProperty("--consent-height", bar.offsetHeight + "px");
	const observer = new ResizeObserver(measure);
	measure();
	observer.observe(bar);
	return () => {
		observer.disconnect();
		root.style.removeProperty("--consent-height");
	};
}

function readSaved(): StoredConsent | null {
	try {
		return readStoredConsent(localStorage);
	} catch {
		return null;
	}
}

const ANSWERED_EVENT = "maky:consent-answered";

/** An answer given on this page counts even where the browser will not keep it (blocked storage): the bar goes. */
let answeredOnThisPage = false;

/** Whether the visitor has answered: on this page, or before, with a choice that still counts. */
function hasAnswer(): boolean {
	return answeredOnThisPage || readSaved() !== null;
}

function subscribeToAnswer(onChange: () => void): () => void {
	window.addEventListener(ANSWERED_EVENT, onChange);
	// An answer given in another tab is this tab's answer too.
	window.addEventListener("storage", onChange);
	return () => {
		window.removeEventListener(ANSWERED_EVENT, onChange);
		window.removeEventListener("storage", onChange);
	};
}

const never = () => () => {};

/** Keeps the answer in this browser and tells the tags. The same for a button and for a tap remembered from before. */
function keepConsent(toggles: ConsentToggles): void {
	const consent = consentFromToggles(toggles);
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

	answeredOnThisPage = true;
	window.dispatchEvent(new Event(ANSWERED_EVENT));
}

/**
 * The cookie bar and its settings.
 *
 * The first layer is in the server's HTML, so it is painted with the page and not after its scripts
 * (`lib/consent/first-paint.ts`). The server cannot read this browser's storage, so it always draws the bar; the
 * script before it keeps it hidden where a choice that still counts is stored, and from hydration on this component
 * decides. On a page reached without a reload (another market's layout) it knows the answer in its first render and
 * draws nothing for a visitor who has given one.
 *
 * The first layer is one short text and the two answers side by side: on a 390 px phone the bar was 260 px tall and
 * covered the hero's green button on a first visit (measured 2026-12-14).
 */
export function CookieConsent() {
	const t = useTranslations("cookieConsent");
	// "Not answered" for the server and for the render that hydrates its HTML, the browser's own answer after that.
	const answered = useSyncExternalStore(subscribeToAnswer, hasAnswer, () => false);
	// False while the bar is still what the server drew, true once this component has read the stored choice.
	const settled = useSyncExternalStore(
		never,
		() => true,
		() => false,
	);
	// Opened again from the footer or the cookies page, to change an answer already given.
	const [reopened, setReopened] = useState(false);
	const [showSettings, setShowSettings] = useState(false);
	const [analytics, setAnalytics] = useState(false);
	const [marketing, setMarketing] = useState(false);

	useEffect(() => {
		// A tap on the bar that came before this component worked (`lib/consent/first-paint.ts`). It counts only where
		// there is no answer yet: with a choice stored the bar was hidden, or a button here has already kept one.
		const early = takeEarlyConsentChoice(window);
		if (!hasAnswer()) {
			if (early === "accept" || early === "reject") {
				const granted = early === "accept";
				keepConsent({ analytics: granted, marketing: granted });
			} else if (early === "settings") {
				// The one intentional render on mount: the visitor asked for the settings before the page could answer.
				// eslint-disable-next-line react-hooks/set-state-in-effect
				setShowSettings(true);
			}
		}

		const open = () => {
			// The switches show the choice that is kept, read again now: opened from the footer after a choice was made
			// on this page, they would otherwise show what the panel held before it. A choice older than twelve months
			// no longer counts (`lib/consent/stored-consent.ts`): nothing is switched on.
			const toggles = togglesFromStored(readSaved());
			setAnalytics(toggles.analytics);
			setMarketing(toggles.marketing);
			setShowSettings(true);
			setReopened(true);
		};
		window.addEventListener("maky:open-consent", open);
		return () => window.removeEventListener("maky:open-consent", open);
	}, []);

	function persistAndApply(nextAnalytics: boolean, nextMarketing: boolean) {
		keepConsent({ analytics: nextAnalytics, marketing: nextMarketing });
		// What is kept is what the switches show next time, whichever button kept it.
		setAnalytics(nextAnalytics);
		setMarketing(nextMarketing);
		setReopened(false);
		setShowSettings(false);
	}

	if (answered && !reopened) return null;

	const acceptAll = () => persistAndApply(true, true);
	const rejectAll = () => persistAndApply(false, false);
	const savePrefs = () => persistAndApply(analytics, marketing);

	// A floor, not a fixed height, and less padding on a phone: side by side on a 320 px screen a button has about
	// 100 px for "Zaakceptuj wszystko", which takes a second line there instead of running out of the button.
	const btnBase =
		"inline-flex min-h-11 items-center justify-center rounded-sm px-3 text-center text-sm leading-tight font-semibold transition-colors sm:px-5";
	const btnSecondary = `${btnBase} border border-sand-300 bg-white text-gray-900 hover:bg-sand-100`;
	const btnAccept = ACCEPT_STANDS_OUT
		? `${btnBase} bg-copper-600 text-white hover:bg-copper-700`
		: btnSecondary;

	return (
		<div
			ref={reserveConsentSpace}
			role="dialog"
			aria-label={t("manageTitle")}
			// Not a text a search result should quote: it is the same sentence on every page.
			data-nosnippet=""
			// As the server drew it, until the stored choice has been read here: the script before the bar hides this
			// one where a choice that still counts is stored, and remembers a tap on it.
			{...(settled ? {} : { [CONSENT_BAR_ATTRIBUTE]: CONSENT_BAR_FIRST_PAINT })}
			className={cn(
				"border-sand-300 fixed inset-x-0 bottom-0 z-[var(--z-consent)] flex max-h-dvh flex-col border-t bg-white/95 shadow-[0_-4px_24px_rgba(0,0,0,0.07)] backdrop-blur-sm print:hidden",
				// Where no script will ever run its buttons would do nothing, and nothing asks for consent either.
				!settled && "noscript:hidden",
			)}
		>
			{/* The panel never grows past the screen: on a phone held sideways the settings scroll inside it and the
			    buttons stay in reach. */}
			<div
				className={cn(
					"mx-auto flex min-h-0 w-full max-w-7xl flex-col px-4 sm:px-6 lg:px-8",
					showSettings ? "py-4" : "py-3",
				)}
			>
				{!showSettings ? (
					<div className="flex min-h-0 flex-col gap-3 overflow-y-auto lg:flex-row lg:items-center lg:justify-between lg:gap-6">
						<p className="text-sm leading-snug text-gray-700 lg:max-w-3xl">
							{t.rich("description", {
								settings: (chunks) => (
									<button
										type="button"
										onClick={() => setShowSettings(true)}
										{...choice("settings")}
										className="font-medium text-gray-900 underline underline-offset-2 transition-colors hover:text-gray-700"
									>
										{chunks}
									</button>
								),
							})}
						</p>
						<div className="grid shrink-0 grid-cols-2 gap-2 sm:flex sm:gap-3">
							<button type="button" onClick={rejectAll} {...choice("reject")} className={btnSecondary}>
								{t("rejectAll")}
							</button>
							<button type="button" onClick={acceptAll} {...choice("accept")} className={btnAccept}>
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

						{/* The two answers for everything side by side, as on the first layer, and the button that keeps what
						    the switches show after them: on a phone a row of its own, where three in a row do not fit. */}
						<div className="mt-4 grid shrink-0 grid-cols-2 gap-2 sm:flex sm:justify-end sm:gap-3">
							<button type="button" onClick={rejectAll} className={btnSecondary}>
								{t("rejectAll")}
							</button>
							<button type="button" onClick={acceptAll} className={btnAccept}>
								{t("acceptAll")}
							</button>
							<button type="button" onClick={savePrefs} className={cn(btnSecondary, "col-span-2")}>
								{t("savePreferences")}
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
