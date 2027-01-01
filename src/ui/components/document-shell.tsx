import localFont from "next/font/local";
import Script from "next/script";
import { type ReactNode } from "react";

import { CatalogueVitals } from "./catalogue-vitals";
import { isDraftModeEnabled } from "@/lib/cms/preview-session";
import { CONSENT_MAX_AGE_MS, CONSENT_STORAGE_KEY } from "@/lib/consent/stored-consent";
import { analyticsUrlRedactionScript } from "./analytics-url-redaction";
import { cloudflareAnalyticsScript } from "./cloudflare-analytics";

// Keep the full face available for names and catalogue copy outside the Latin subset.
// Only the second face supplies the metric-adjusted system fallback, after both Geist faces.
//
// Each face declares the characters it holds (`unicode-range`). A browser cannot know what an
// undeclared face contains without downloading it: any character the subset lacks, a star or a
// check mark included, fetched the whole second file (58.5 kB on top of 40.6 kB) although it has
// no such glyph either. The second face is declared only for what the subset lacks, so it is
// fetched for Greek or Cyrillic and for nothing else. next/font wants literals here, so the two
// strings are copies of `src/styles/fonts/unicode-ranges.json`, which
// `scripts/brand/generate-geist-latin.py` writes from the files; `brand-fonts.test.ts` compares them.
const GeistSans = localFont({
	src: "../../styles/fonts/Geist-Latin.woff2",
	variable: "--font-geist-sans",
	weight: "100 900",
	adjustFontFallback: false,
	declarations: [
		{
			prop: "unicode-range",
			value:
				"U+0020-007E,U+00A0-00AC,U+00AE-0113,U+0116-012B,U+012E-0137,U+0139-013E,U+0141-0148,U+014A-014D,U+0150-017E,U+018F,U+0192,U+01CD-01CE,U+01E4-01E9,U+0218-021B,U+0237,U+0259,U+02B9,U+02BC,U+02C6-02C8,U+02D8-02DD,U+0300-0304,U+0306-0308,U+030A-030C,U+0312,U+0326-0328,U+0335-0338,U+1E20-1E21,U+1E80-1E85,U+1E9E,U+1EBC-1EBD,U+1EF2-1EF3,U+1EF8-1EF9,U+2013-2014,U+2018-201A,U+201C-201E,U+2020-2022,U+2026,U+2030,U+2032-2033,U+2039-203A,U+2044,U+2070,U+2074-2079,U+2080-2089,U+20AA,U+20AC,U+20B4,U+20B9,U+20BD,U+2107,U+2116-2117,U+2122,U+2153-2155,U+215B-215E,U+2190-2199,U+219D,U+21A9-21AA,U+21B0-21B1,U+21B3-21B5,U+21E4-21E5,U+21E7,U+2202,U+2206,U+220F,U+2211-2212,U+221A,U+221E,U+222B,U+2248,U+2260,U+2264-2265,U+25B2-25B3,U+25B6-25B7,U+25BC-25BD,U+25C0-25C1,U+25CA-25CC,U+25CF,U+FB01-FB02",
		},
	],
});
const GeistFull = localFont({
	src: "../../../node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2",
	variable: "--font-geist-full",
	weight: "100 900",
	preload: false,
	declarations: [
		{
			prop: "unicode-range",
			value:
				"U+039B,U+03A9,U+03BB,U+03C0,U+0400-045F,U+0462-0463,U+046A-046B,U+0472-0475,U+0490-0493,U+0496-0497,U+049A-049B,U+04A2-04A3,U+04AE-04B3,U+04B6-04B7,U+04BA-04BB,U+04C0,U+04CF,U+04D8-04D9,U+04E2-04E3,U+04E8-04E9,U+04EE-04EF,U+0E3F,U+23CE,U+240B-240C,U+2460-2468,U+24EA,U+24FF,U+2639-263A,U+2776-277E,U+3003,U+3008-3011,U+3014-3017,U+301C,U+A78B-A78C,U+F8FF",
		},
	],
});

const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID;
const CF_WEB_ANALYTICS_TOKEN = process.env.NEXT_PUBLIC_CF_WEB_ANALYTICS_TOKEN;

/**
 * The `<html>` document for the two public roots. Private reply links have their own analytics-free root.
 *
 * There are two public root layouts, and that is what lets `lang` be true. `<html>` can only be
 * emitted by a root layout, and a root layout at `app/` has no `params` — `[channel]` sits
 * below it — so a single root could only ever hardcode one language. It hardcoded `sk`, and
 * all twelve markets were served `lang="sk"`; a client effect corrected it after hydration,
 * which is invisible to anything that does not run JavaScript and arrives too late for a
 * screen reader's first announcement.
 *
 * So the market segment owns its own document (`app/[channel]/layout.tsx`) and everything
 * without a market shares another (`app/(site)/layout.tsx`). The chrome that must be
 * identical in both — fonts, consent defaults, tag manager, analytics — lives here rather
 * than being copied into each, because a consent default that drifts between two roots is
 * the kind of difference nobody notices until it matters.
 *
 * No GeistMono. next/font preloads every font it is given — the mono face was fetched at
 * high priority on every page while the LCP image waited — and nothing renders it:
 * `font-mono` has no remaining use in src/, and the `--font-mono` token in brand.css names
 * "Geist Mono" while the @font-face family is "GeistMono", so the utility never selected
 * this file anyway.
 *
 * The sans face had the same mismatch and nobody noticed until 2026-09-22: `--font-sans`
 * named "Geist" while next/font declares "GeistSans", so this preload ran on every page and
 * the text was drawn in the visitor's system font. brand.css now reads `--font-geist-sans`,
 * the variable this class sets on <html>, and `brand-fonts.test.ts` keeps it that way.
 *
 * No analytics at all during a CMS draft preview (`preview-v1.md`, „Súkromie a cache“): no
 * tag manager (so no GA4, no Ads) and no Cloudflare beacon while Next's Draft Mode is on.
 * Draft Mode is only ever switched on by `/api/cms/preview`, and reading it costs a
 * prerender nothing — at build time it simply answers "off".
 */
export function DocumentShell({ lang, children }: { lang: string; children: ReactNode }) {
	return (
		<html lang={lang} className={`${GeistSans.variable} ${GeistFull.variable} min-h-dvh`}>
			<body className="min-h-dvh font-sans">
				<TagManagerNoscript />

				{/* No <SpeedInsights />. It only works on Vercel's platform; this site is
				    served by PM2 behind nginx, so its script 404s and the browser refuses
				    the HTML response as `text/html`. It has never reported a single metric.
				    Cloudflare Web Analytics below is the one that actually works. */}
				{children}

				<AnalyticsScripts />
			</body>
		</html>
	);
}

/** The tag manager's no-JavaScript fallback, where GTM asks for it: first in `<body>`. */
async function TagManagerNoscript(): Promise<ReactNode> {
	if (!GTM_ID || (await isDraftModeEnabled())) return null;
	return (
		<noscript>
			<iframe
				src={`https://www.googletagmanager.com/ns.html?id=${GTM_ID}`}
				height="0"
				width="0"
				style={{ display: "none", visibility: "hidden" }}
				title="Google Tag Manager"
			/>
		</noscript>
	);
}

/** Consent defaults, the tag manager and the Cloudflare beacon — none of them in a preview. */
async function AnalyticsScripts(): Promise<ReactNode> {
	if (await isDraftModeEnabled()) return null;
	return (
		<>
			{GTM_ID ? (
				<>
					{/* eslint-disable-next-line @next/next/no-before-interactive-script-outside-document --
					    The rule recognises `app/layout.tsx` and this file is not one, but it IS
					    rendered by both root layouts and nothing else — which is exactly the
					    position the rule is protecting. The strategy is load-bearing: the consent
					    defaults must be in dataLayer before the container below can read them, and
					    so must the URL redaction appended to them (./analytics-url-redaction.ts),
					    which keeps checkout, Stripe and password-reset values out of every hit. */}
					<Script
						id="maky-consent-default"
						strategy="beforeInteractive"
						dangerouslySetInnerHTML={{
							__html: `
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('consent', 'default', {
  ad_storage: 'denied',
  ad_user_data: 'denied',
  ad_personalization: 'denied',
  analytics_storage: 'denied',
  personalization_storage: 'denied',
  functionality_storage: 'granted',
  security_storage: 'granted',
  wait_for_update: 500
});
try {
  var s = JSON.parse(localStorage.getItem('${CONSENT_STORAGE_KEY}') || 'null');
  if (s && s.consent && typeof s.ts === 'number' && Date.now() - s.ts < ${CONSENT_MAX_AGE_MS}) { gtag('consent', 'update', s.consent); }
} catch (e) {}
${analyticsUrlRedactionScript}`,
						}}
					/>
					{/* lazyOnload, not afterInteractive. The container and gtag/js are
					    304 KB — 49% of all script bytes on the page — and they land in
					    the middle of the TBT window: measured 183 ms of blocking time
					    out of 284 ms total, and blocking both of them moved TBT from
					    284 to 103 ms. Loading during idle after `load` keeps every tag,
					    GA4, Ads and Consent Mode exactly as they are; it only stops them
					    competing with the page's own hydration. The consent defaults
					    above stay beforeInteractive, so dataLayer still carries the
					    denied state before the container ever reads it. */}
					<Script
						id="maky-gtm"
						strategy="lazyOnload"
						dangerouslySetInnerHTML={{
							__html: `
(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','${GTM_ID}');
`,
						}}
					/>
					<CatalogueVitals />
				</>
			) : null}

			{CF_WEB_ANALYTICS_TOKEN ? (
				// eslint-disable-next-line @next/next/no-before-interactive-script-outside-document -- as above
				<Script
					id="cf-web-analytics"
					strategy="beforeInteractive"
					dangerouslySetInnerHTML={{ __html: cloudflareAnalyticsScript(CF_WEB_ANALYTICS_TOKEN) }}
				/>
			) : null}
		</>
	);
}
