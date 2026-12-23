import { ROUTE_WORDS } from "@/lib/channel-map";
import { ACCESS_PARAMS } from "./analytics-url-redaction";

/**
 * Cloudflare Web Analytics, which never hears about the pages that belong to one customer.
 *
 * Its script reads the address of the page by itself, and that of the page before it. There is no setting to
 * shorten either, and some of ours name an order (`/account/orders/4821`) or carry a value that opens a checkout.
 * So those pages are not measured at all: the account, sign-in, the checkout, ratings and questions opened from
 * an e-mail, and the withdrawal.
 *
 * - A document that opens on such a page, or comes from one, never loads the script.
 * - The shop changes pages without loading a new document, and the script stays. It reports the page view after
 *   a change and once more when the tab is hidden. From the first such page on, what it sends is dropped here,
 *   whichever way it sends it, until the next document. A few public pages go uncounted; that is the price.
 *
 * Google is not affected: it is told a shortened address (`analytics-url-redaction.ts`).
 *
 * ES5 on purpose: it is inlined as a string and executed as is, not compiled.
 */
const PRIVATE_PAGES = [
	"account",
	"login",
	"signup",
	"orders",
	"checkout",
	"hodnotenie",
	"otazka",
	"odstupenie-od-zmluvy",
	...Object.values(ROUTE_WORDS["odstupenie-od-zmluvy"]!),
];

export const cloudflareAnalyticsScript = (token: string): string => `
(function () {
	var PAGE = /^(?:\\/[a-z]{2})?\\/(?:${[...new Set(PRIVATE_PAGES)].join("|")})(?:\\/|$)/;
	var KEYS = /[?&](?:${ACCESS_PARAMS.join("|")})=/;
	var a = document.createElement("a");
	function isPrivate(href) {
		if (!href) return false;
		a.href = href;
		return a.host === location.host && (PAGE.test(a.pathname) || KEYS.test(a.search));
	}
	var off = isPrivate(location.href) || isPrivate(document.referrer);
	if (off) return;
	function look(href) { if (!off && isPrivate(String(href))) off = true; }
	function drops(url) { look(location.href); return off && /\\/cdn-cgi\\/rum/.test(String((url && url.url) || url)); }

	["pushState", "replaceState"].forEach(function (name) {
		var original = history[name];
		history[name] = function (state, title, url) {
			if (url) look(url);
			return original.apply(this, arguments);
		};
	});
	window.addEventListener("popstate", function () { look(location.href); });
	if (window.navigation && navigation.addEventListener)
		navigation.addEventListener("navigate", function (e) { look(e.destination.url); });

	var beacon = navigator.sendBeacon;
	if (beacon) navigator.sendBeacon = function (url) { return drops(url) || beacon.apply(navigator, arguments); };
	var fetch = window.fetch;
	if (fetch) window.fetch = function (url) {
		return drops(url) ? Promise.resolve(new Response(null, { status: 204 })) : fetch.apply(window, arguments);
	};
	var open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
	XMLHttpRequest.prototype.open = function (method, url) { this.makyUrl = url; return open.apply(this, arguments); };
	XMLHttpRequest.prototype.send = function () { if (!drops(this.makyUrl)) return send.apply(this, arguments); };

	function load() {
		if (off) return;
		var script = document.createElement("script");
		script.src = "https://static.cloudflareinsights.com/beacon.min.js";
		script.setAttribute("data-cf-beacon", ${JSON.stringify(JSON.stringify({ token }))});
		document.body.appendChild(script);
	}
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load);
	else load();
})();
`;
