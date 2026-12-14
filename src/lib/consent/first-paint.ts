/**
 * The cookie bar in the server's HTML (`ui/components/cookie-consent.tsx`), and the one script that makes that safe.
 *
 * The bar used to be drawn only after the page's scripts had run and read the stored choice, so a first-time
 * visitor waited for hydration to see it. The audit of 2026-12-13 (M-11) reports that on a roof-rack listing the
 * bar's text was the largest element of the first screen in its Lighthouse run, which makes that paint wait for
 * the scripts; that run was not repeated here. The server cannot know whether this browser has already answered,
 * so it always sends the bar, and this script, placed in the HTML just before it and run by the parser before the
 * bar is painted, does two things:
 *
 * - **A choice that still counts is stored**: it adds one style rule that keeps the bar as the server drew it
 *   hidden, until the component takes over. A returning visitor never sees it flash. A rule in `<head>` and not an
 *   attribute on `<html>`: React compares the attributes of `<html>` when it hydrates and reports one it did not
 *   render, while an element a script added to `<head>` is left alone. The record that counts is the one
 *   `readStoredConsent` and the consent defaults in `document-shell.tsx` accept: with a time, younger than twelve
 *   months.
 * - **A tap that comes before the component works** is remembered, so it is not lost: the bar is on screen from the
 *   first paint, its buttons answer only once the scripts have run, and "Odmietnuť" tapped in between has to count.
 *   The component reads the remembered tap when it mounts and acts on it as if it had been tapped then. Nothing is
 *   stored and no consent signal is sent by this script itself.
 */

import { CONSENT_MAX_AGE_MS, CONSENT_STORAGE_KEY } from "./stored-consent";

/** On the bar as the server drew it; the component drops it once it has read the stored choice. */
export const CONSENT_BAR_ATTRIBUTE = "data-consent-bar";
export const CONSENT_BAR_FIRST_PAINT = "first-paint";

/** The style element the script adds while a choice that still counts is stored, and its one rule. */
export const CONSENT_KEPT_STYLE_ID = "maky-consent-kept";
export const CONSENT_KEPT_STYLE = `[${CONSENT_BAR_ATTRIBUTE}="${CONSENT_BAR_FIRST_PAINT}"]{display:none!important}`;

/** On the bar's controls: what a tap on each means. */
export const CONSENT_CHOICE_ATTRIBUTE = "data-consent-choice";
export type EarlyConsentChoice = "accept" | "reject" | "settings";

/** Where the script leaves a tap for the component, and how the component tells it to stop listening. */
export const EARLY_CHOICE_GLOBAL = "__makyConsentEarly";
export const EARLY_CHOICE_STOP_GLOBAL = "__makyConsentEarlyStop";

export const consentFirstPaintScript = `(function(){
try{var s=JSON.parse(localStorage.getItem('${CONSENT_STORAGE_KEY}')||'null');
if(s&&typeof s.consent==='object'&&s.consent&&typeof s.ts==='number'&&Date.now()-s.ts<${CONSENT_MAX_AGE_MS}){var c=document.createElement('style');c.id='${CONSENT_KEPT_STYLE_ID}';c.textContent='${CONSENT_KEPT_STYLE}';document.head.appendChild(c)}}catch(e){}
function early(e){var t=e.target;var b=t&&t.closest?t.closest('[${CONSENT_CHOICE_ATTRIBUTE}]'):null;
if(b&&b.closest('[${CONSENT_BAR_ATTRIBUTE}="${CONSENT_BAR_FIRST_PAINT}"]')){window.${EARLY_CHOICE_GLOBAL}=b.getAttribute('${CONSENT_CHOICE_ATTRIBUTE}')}}
document.addEventListener('click',early,true);
window.${EARLY_CHOICE_STOP_GLOBAL}=function(){document.removeEventListener('click',early,true)};
})();`;

/**
 * The tap the script remembered, taken once: the listener is removed and the note cleared, so a later mount of the
 * component (another market's layout) finds nothing.
 */
export function takeEarlyConsentChoice(target: object): EarlyConsentChoice | null {
	const holder = target as Record<string, unknown>;
	const stop = holder[EARLY_CHOICE_STOP_GLOBAL];
	if (typeof stop === "function") (stop as () => void)();
	const choice = holder[EARLY_CHOICE_GLOBAL];
	holder[EARLY_CHOICE_GLOBAL] = undefined;
	holder[EARLY_CHOICE_STOP_GLOBAL] = undefined;
	return choice === "accept" || choice === "reject" || choice === "settings" ? choice : null;
}
