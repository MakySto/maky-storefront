/**
 * Words written before the scripts of a page have arrived stay, also after the next letter:
 *
 *   node scripts/sandbox/early-typing.mjs
 *
 * On a slow line the contact form and the withdrawal form are there seconds before they work. The scripts are
 * held back here, two fields are filled in, the scripts are let go and one more letter is typed. Needs the web of
 * scripts/sandbox/reviews/README.md with both forms on. Sends nothing.
 */
import { createRequire } from "node:module";

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
// The contact page first shows a copy of its form that is replaced by the answer to the request.
const live = (name) => `form:not([inert] *) [name="${name}"]`;
const FORMS = [
	["contact", "/sk/kontakt", live("message"), live("email")],
	["a quote", "/sk/kontakt#quote=CoolZ%20(TK20410)", live("name"), live("email")],
	[
		"withdrawal",
		"/sk/odstupenie-od-zmluvy",
		'[data-view] [autocomplete="email"]',
		'[data-view] [autocomplete="name"]',
	],
	["purchase", "/sk/odstupenie-od-zmluvy", "[data-view] textarea", '[data-view] input[id$="-orderNumber"]'],
];

let failed = 0;
const browser = await chromium.launch();
for (const [name, path, first, second] of FORMS) {
	const context = await browser.newContext({ locale: "sk-SK" });
	const page = await context.newPage();
	page.setDefaultTimeout(15_000);
	let letGo;
	const held = new Promise((resolve) => (letGo = resolve));
	await context.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		if (!["localhost", "127.0.0.1"].includes(url.hostname)) return route.abort();
		if (url.pathname.startsWith("/_next/static/") && url.pathname.endsWith(".js")) await held;
		return route.continue();
	});
	await page.goto(WEB + path, { waitUntil: "commit" });
	const [one, two] = [page.locator(first), page.locator(second)];
	await one.fill("before");
	await two.fill("also before");
	letGo();
	await page.waitForLoadState("load");
	await page.waitForTimeout(2_000);
	await two.press("End");
	await two.pressSequentially("!");
	const seen = [await one.inputValue(), await two.inputValue()];
	const holds = seen[0] === "before" && seen[1] === "also before!";
	if (!holds) failed += 1;
	console.log(`${holds ? "ok  " : "FAIL"} ${name}${holds ? "" : ` | ${JSON.stringify(seen)}`}`);
	await context.close();
}
await browser.close();
console.log(failed ? `${failed} FAILED` : "all hold");
process.exit(failed ? 1 : 0);
