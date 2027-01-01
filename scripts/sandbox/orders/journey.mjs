/**
 * The order detail in a real browser, the way a signed-in customer opens it: the purchase as it was recorded,
 * „Ohodnotiť“ that leads to that purchase and no other, somebody else's order refused.
 *
 *   node scripts/sandbox/orders/journey.mjs <folder for the pictures>
 *
 * Needs the sandbox of scripts/sandbox/reviews/README.md. The shop is the stand-in there, not a real Saleor.
 * Prints one line per check and ends with exit code 1 when one of them does not hold.
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const out = process.argv[2] ?? "/tmp/orders";
mkdirSync(out, { recursive: true });
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const SHOP = "http://127.0.0.1:3191";
const sample = JSON.parse(readFileSync(path.join(import.meta.dirname, "orders.json"), "utf8"));

// 121 orders of one customer: the described ones, and plain ones down to the oldest.
const known = new Set(sample.orders.map(({ number }) => number));
const plain = Array.from({ length: 200 }, (_, at) => 4822 - at)
	.filter((number) => !known.has(number))
	.slice(0, sample.total - sample.orders.filter(({ customer }) => customer === 1).length)
	.map((number) => ({
		number,
		email: "jana@example.test",
		customer: 1,
		created: new Date(Date.UTC(2026, 10, 1) - (4822 - number) * 86_400_000).toISOString(),
		lines: [
			{
				number: 20_000 + number,
				product: 1,
				name: `Strešný nosič ${number}`,
				sku: `TEST-${number}`,
				gross: 100,
			},
		],
	}));
const orders = [...sample.orders, ...plain].sort((a, b) => b.number - a.number);
await fetch(`${SHOP}/state`, { method: "POST", body: JSON.stringify({ ...sample, orders }) });
const oldest = plain.at(-1).number;

let failed = 0;
const check = (what, holds, seen = "") => {
	if (!holds) failed += 1;
	console.log(`${holds ? "ok  " : "FAIL"} ${what}${holds ? "" : ` | ${String(seen).slice(0, 300)}`}`);
};
const squash = (text) => text.replace(/\s+/g, " ");

const browser = await chromium.launch();
const signedIn = async (viewport) => {
	const context = await browser.newContext({ viewport, locale: "sk-SK", deviceScaleFactor: 2 });
	// Nothing leaves this computer, whatever a page asks for.
	await context.route(
		(url) => !["localhost", "127.0.0.1"].includes(url.hostname),
		(route) => route.abort(),
	);
	const page = await context.newPage();
	await page.goto(`${WEB}/sk/login`);
	await page.locator('input[type="email"]').first().fill("jana@example.test");
	await page.locator('input[type="password"]').first().fill("sandbox");
	await page.locator('form:has(input[type="password"]) button[type="submit"]').first().click();
	await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 20_000 });
	return { context, page };
};
const open = async (page, number) => {
	const errors = [];
	const listen = (error) => errors.push(error.message);
	page.on("pageerror", listen);
	const response = await page.goto(`${WEB}/sk/account/orders/${number}`, { waitUntil: "networkidle" });
	page.off("pageerror", listen);
	return { status: response.status(), text: squash(await page.locator("main").innerText()), errors };
};
const line = (page, number) =>
	page.locator(`[data-line="${Buffer.from(`OrderLine:${number}`).toString("base64")}"]`);

try {
	const { context, page } = await signedIn({ width: 1440, height: 1000 });

	const first = await open(page, 4821);
	check(
		"4821 opens without an error in the page",
		first.status === 200 && !first.errors.length,
		first.errors,
	);
	const chains = squash(await line(page, 9002).innerText());
	check(
		"4821 prints the bought name, size, count and price, and not the SKU",
		["Snehové reťaze", "205/55 R16", "99,80"].every((part) => chains.includes(part)) &&
			/2/.test(chains) &&
			!/TEST-205|CFMP/.test(chains),
		chains,
	);
	const second = squash(await line(page, 9003).innerText());
	check(
		"4821 tells the second line of the same product apart",
		second.includes("225/45 R17") && second.includes("69,90"),
		second,
	);
	check("4821 names nothing of the newer order 4822", !first.text.includes("Strešný box"), first.text);
	await page.screenshot({ path: path.join(out, "objednavka-4821-pocitac.png"), fullPage: true });

	for (const [number, own, size] of [
		[9002, "205/55 R16", "225/45 R17"],
		[9003, "225/45 R17", "205/55 R16"],
	]) {
		await open(page, 4821);
		await line(page, number)
			.getByRole("link", { name: /Ohodnotiť/ })
			.click();
		await page.waitForURL(/hodnotenia\/4821/);
		await page.waitForLoadState("networkidle");
		const desk = squash(await page.locator("main").innerText());
		check(
			`rating line ${number} asks about ${own} of order 4821`,
			desk.includes(own) && !desk.includes("Strešný box"),
			desk,
		);
		check(
			`rating line ${number} does not open the other size`,
			!(await page.getByRole("heading", { name: size }).count()),
			desk,
		);
		await page.screenshot({ path: path.join(out, `hodnotenie-4821-${number}.png`), fullPage: true });
	}

	const two = await context.newPage();
	await Promise.all([open(page, 4821), open(two, 4822)]);
	const hrefs = async (tab) =>
		tab.getByRole("link", { name: /Ohodnotiť/ }).evaluateAll((all) => all.map((a) => a.href));
	const [a, b] = [await hrefs(page), await hrefs(two)];
	check(
		"two tabs keep their own order",
		a.length === 2 && a.every((h) => h.includes("/4821")) && b.length === 1 && b[0].includes("/4822"),
		JSON.stringify([a, b]),
	);
	await two.close();

	const gone = await open(page, 4810);
	check(
		"a product no longer sold keeps its name, size and price",
		["Snehové reťaze staré", "195/65 R15", "59,90"].every((part) => gone.text.includes(part)),
		gone.text,
	);
	check(
		"a product no longer sold has no link to a page",
		!(await line(page, 24810).locator('a[href*="/products/"], a[href*="demo-"]').count()),
	);

	await open(page, 4809);
	const same = [await line(page, 24809).innerText(), await line(page, 24899).innerText()].map(squash);
	check(
		"two lines with one code keep their own size",
		same[0].includes("205/55 R16") && same[1].includes("225/45 R17"),
		JSON.stringify(same),
	);

	const back = await open(page, 4808);
	const waiting = await open(page, 4807);
	console.log(
		`     returned 4808: rate links ${await (async () => {
			await open(page, 4808);
			return page.getByRole("link", { name: /Ohodnotiť/ }).count();
		})()}`,
	);
	await open(page, 4807);
	check(
		"an order not yet shipped cannot be rated",
		!(await page.getByRole("link", { name: /Ohodnotiť/ }).count()),
		waiting.text,
	);
	check("a returned order opens", back.status === 200 && back.text.includes("4808"), back.text);

	for (const number of [orders.filter((each) => each.customer === 1)[100].number, oldest]) {
		const deep = await open(page, number);
		check(
			`order ${number} beyond the first hundred opens`,
			deep.text.includes(`Strešný nosič ${number}`),
			deep.text,
		);
	}
	const foreign = await open(page, 100);
	const none = await open(page, 999_999);
	const plainText = (each) => each.text.replaceAll(/\d+/g, "#");
	check("somebody else's order is not shown", !/9100|DEMO/.test(foreign.text), foreign.text);
	check(
		"somebody else's order looks like one that does not exist",
		foreign.status === none.status && plainText(foreign) === plainText(none),
		JSON.stringify([foreign, none]),
	);
	await context.close();

	const phone = await signedIn({ width: 390, height: 844 });
	await open(phone.page, 4821);
	const wide = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	check("nothing sticks out on a phone", wide <= 0, wide);
	await phone.page.screenshot({ path: path.join(out, "objednavka-4821-mobil.png"), fullPage: true });
	await phone.context.close();
} finally {
	await browser.close();
}
console.log(failed ? `${failed} failed` : "all hold");
process.exit(failed ? 1 : 0);
