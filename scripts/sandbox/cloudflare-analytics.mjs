/**
 * Which pages Cloudflare Web Analytics hears about, in a browser:
 *
 *   NEXT_PUBLIC_CF_WEB_ANALYTICS_TOKEN=sandbox next build && node scripts/sandbox/cloudflare-analytics.mjs
 *
 * The script of Cloudflare is replaced by one that behaves as theirs does: it reports a page when it loads, after
 * every change of page and when the tab is hidden, with the address and the referrer of that moment, and once in
 * every way a browser can send. Needs the web and the orders of scripts/sandbox/reviews/README.md.
 */
import { createRequire } from "node:module";

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const STAND_IN = `(function () {
	var to = "https://cloudflareinsights.com/cdn-cgi/rum";
	function say(why) {
		var body = JSON.stringify({ why: why, location: location.href, referrer: document.referrer });
		navigator.sendBeacon(to, body);
		fetch(to, { method: "POST", body: body, mode: "no-cors" }).catch(function () {});
		var x = new XMLHttpRequest(); x.open("POST", to); x.send(body);
	}
	window.standIn = say;
	var push = history.pushState;
	history.pushState = function () { push.apply(this, arguments); say("change"); };
	addEventListener("popstate", function () { say("back"); });
	say("load");
})();`;

let failed = 0;
const browser = await chromium.launch();
async function visit(name, expected, steps) {
	const context = await browser.newContext({ locale: "sk-SK" });
	const heard = [];
	let loads = 0;
	await context.route(
		(url) => !["localhost", "127.0.0.1"].includes(url.hostname),
		(route) => {
			const request = route.request();
			if (request.url().includes("beacon.min.js")) {
				loads += 1;
				return route.fulfill({ contentType: "text/javascript", body: STAND_IN });
			}
			if (!request.url().includes("/cdn-cgi/rum")) return route.abort();
			heard.push(JSON.parse(request.postData() ?? "{}"));
			return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
		},
	);
	const page = await context.newPage();
	page.setDefaultTimeout(15_000);
	const go = async (path) => {
		await page.goto(WEB + path);
		await page.waitForTimeout(700);
	};
	await steps(page, go);
	await page.evaluate(() => window.standIn?.("hidden"));
	await page.waitForTimeout(500);
	const seen = [...new Set(heard.map((one) => new URL(one.location).pathname))];
	const personal = /account|checkout|login|hodnotenie\b(?!-)|otazka|odstupenie/;
	const leaked = heard.filter((one) => personal.test(one.location) || personal.test(one.referrer));
	const holds = !leaked.length && JSON.stringify(seen) === JSON.stringify(expected);
	if (!holds) failed += 1;
	console.log(
		`${holds ? "ok  " : "FAIL"} ${name} | script ${loads}x, heard ${heard.length}: ${seen.join(" ")}`,
	);
	if (leaked.length) console.log("     ", JSON.stringify(leaked[0]));
	await context.close();
}

/** A change of page as the shop does it, without a new document. */
const follow = async (page, path) => {
	const before = await page.evaluate(() => (window.sameDocument = Math.random()));
	await page.evaluate((to) => window.next.router.push(to), path);
	await page.waitForURL((url) => url.pathname === path);
	await page.waitForTimeout(700);
	if ((await page.evaluate(() => window.sameDocument)) !== before) throw new Error(`${path}: a new document`);
};

await visit("public pages are measured", ["/sk", "/sk/kontakt"], async (page, go) => {
	await go("/sk");
	await follow(page, "/sk/kontakt");
});
for (const path of [
	"/sk/account/orders/4821",
	"/sk/login",
	"/checkout?checkout=abc",
	"/sk/hodnotenie",
	"/sk/otazka",
	"/sk/odstupenie-od-zmluvy",
	"/de/widerrufsrecht",
	"/sk?token=abc",
])
	await visit(`nothing about ${path}`, [], (_page, go) => go(path));
await visit("public ratings page is measured", ["/sk/hodnotenie-obchodu"], (_page, go) =>
	go("/sk/hodnotenie-obchodu"),
);
await visit("from the shop into the withdrawal and back", ["/sk"], async (page, go) => {
	await go("/sk");
	await follow(page, "/sk/odstupenie-od-zmluvy");
	await page.goBack();
	await page.waitForTimeout(700);
});
await visit("a public page after the withdrawal in a new document", [], async (page, go) => {
	await go("/sk/odstupenie-od-zmluvy");
	await page.goto(`${WEB}/sk/kontakt`, { referer: `${WEB}/sk/odstupenie-od-zmluvy` });
	await page.waitForTimeout(700);
});
await browser.close();
console.log(failed ? `${failed} FAILED` : "all hold");
process.exit(failed ? 1 : 0);
