/**
 * The contact form in a real browser, over one build:
 *
 *   PGURL=postgres://…/…_test node scripts/sandbox/contact.mjs <folder for the pictures>
 *
 * A mistake, then a lost answer, then the same message again: one KON with the topic, the product and the words
 * of the first try. A quote for a fridge without a question already answered. The switch of the form turned off
 * and on by a restart, with a card left open. Needs the sandbox of scripts/sandbox/reviews/README.md with the
 * contact form of the CMS in `sink` mode; it starts the web itself, with the variables of this process.
 */
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import path from "node:path";

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const { PGURL } = process.env;
if (!/@(127\.0\.0\.1|localhost)[:/].*_test$/.test(PGURL ?? ""))
	throw new Error("PGURL: a _test database here");
const out = process.argv[2] ?? "/tmp/contact";
mkdirSync(out, { recursive: true });
const WEB = "http://localhost:3100";
const SHOP = "http://127.0.0.1:3191";
const CMS = "http://127.0.0.1:3193";
const run = Date.now().toString(36);

let failed = 0;
const check = (what, holds, seen = "") => {
	if (!holds) failed += 1;
	console.log(`${holds ? "ok  " : "FAIL"} ${what}${holds ? "" : ` | ${JSON.stringify(seen).slice(0, 500)}`}`);
};
const cms = (how) => fetch(`${CMS}/sandbox/cms`, { method: "POST", body: JSON.stringify(how) });
const stored = (email) =>
	JSON.parse(
		execFileSync("psql", [
			PGURL,
			"-Atc",
			`SELECT coalesce(json_agg(to_jsonb(r)), '[]') FROM contact_requests r WHERE customer_email = '${email}'`,
		]).toString(),
	);

async function web(env = {}) {
	const child = spawn("node", ["node_modules/next/dist/bin/next", "start", "-p", "3100"], {
		stdio: "ignore",
		env: { ...process.env, ...env },
	});
	for (let tries = 0; tries < 100; tries++) {
		if (
			await fetch(`${WEB}/robots.txt`).then(
				(r) => r.ok,
				() => false,
			)
		)
			break;
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	return () => new Promise((resolve) => (child.once("exit", resolve), child.kill()));
}

const before = await (await fetch(`${SHOP}/state`)).json();
await fetch(`${SHOP}/state`, {
	method: "POST",
	body: JSON.stringify({
		// The numbers the two categories have in the shop: the web knows them by those.
		categories: [
			{ number: 2, slug: "stresne-nosice", name: "Strešné nosiče" },
			{ number: 10, slug: "autochladnicky", name: "Autochladničky" },
		],
		products: [
			{
				number: 83,
				slug: "pro-user-coolz-83-l",
				name: "Autochladnička PRO-USER CoolZ 83 l",
				category: 10,
				quote: true,
				variants: [{ number: 830, name: "TK20410" }],
			},
			{
				number: 84,
				slug: "demo-nosic",
				name: "Strešný nosič DEMO na Škoda Octavia",
				category: 2,
				variants: [{ number: 840, name: "N21048" }],
			},
		],
	}),
});

const browser = await chromium.launch();
const complaints = [];
async function open(address, viewport = { width: 1440, height: 900 }) {
	const context = await browser.newContext({ viewport, locale: "sk-SK", deviceScaleFactor: 2 });
	await context.route(
		(url) => !["localhost", "127.0.0.1"].includes(url.hostname),
		(route) => route.abort(),
	);
	const page = await context.newPage();
	page.setDefaultTimeout(12_000);
	page.on("pageerror", (error) => complaints.push(`${address}: ${error.message}`));
	page.on("console", (line) => {
		if (/hydrat|#418|#423|#425/i.test(line.text())) complaints.push(`${address}: ${line.text()}`);
	});
	page.on("response", (r) => {
		if (r.status() >= 500 && r.url().startsWith(WEB)) complaints.push(`${r.status()} ${r.url()}`);
	});
	await page.goto(`${WEB}${address}`, { waitUntil: "networkidle" });
	const refuse = page.getByRole("button", { name: "Odmietnuť všetko" });
	if (await refuse.isVisible().catch(() => false)) await refuse.click();
	return page;
}
const picture = (page, name) => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
const overflow = (page) =>
	page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
// The page first shows a copy of the form that nobody can write into. A script could, a visitor cannot.
const about = (page, form = page.locator("form:has(textarea):not([inert] *)")) => ({
	name: form.getByLabel("Meno a priezvisko"),
	email: form.getByLabel("E-mail", { exact: true }),
	message: form.locator('textarea[name="message"]'),
	send: form.getByRole("button", { name: "Odoslať správu" }),
});

let stop = await web({ MAKY_CONTACT_FORM_MARKETS: "sk" });
try {
	await cms({});

	// 1. A question from a product page: a wrong e-mail, a lost answer, the same again.
	const asker = `kontakt-${run}@example.test`;
	const product = await open("/sk/demo-nosic", { width: 390, height: 844 });
	await product.getByRole("button", { name: "Opýtať sa na produkt" }).click();
	const ask = about(product);
	const drawer = product.getByRole("dialog");
	check(
		"the question names the product and its code",
		/Škoda Octavia[\s\S]*N21048/.test(await drawer.innerText()),
	);
	check("a roof rack asks about the car", (await drawer.innerText()).includes("typ strechy"));
	await ask.message.fill("Pasuje aj na kombi z roku 2015?");
	await ask.name.fill("Jana Príkladová");
	await ask.email.fill("jana@");
	await ask.send.click();
	await drawer.getByText("Zadajte platný e-mail.").waitFor();
	check("the mistake has the focus", await ask.email.evaluate((field) => field === document.activeElement));
	await picture(product, "1-chyba-390");
	await ask.email.fill(asker);
	await cms({ lose: "answer" });
	await ask.send.click();
	await drawer.getByText("Správu sa nepodarilo odoslať").waitFor();
	check("a lost answer keeps the words", (await ask.message.inputValue()).startsWith("Pasuje aj na kombi"));
	await cms({});
	await ask.send.click();
	const accepted = await drawer.getByText(/Číslo podania: KON-/).innerText();
	const kept = stored(asker);
	check("one KON for all of it", kept.length === 1 && accepted.includes(kept[0].submission_number), kept);
	check(
		"stored with the product and its code",
		/demo-nosic/.test(JSON.stringify(kept)) && /N21048/.test(JSON.stringify(kept)),
		kept,
	);
	await picture(product, "2-prijate-390");
	await drawer.getByRole("button", { name: "Nová správa" }).click();
	check(
		"a new message starts empty",
		(await ask.message.inputValue()) === "" && (await ask.name.inputValue()) === "",
	);

	// 2. The general form: the topic survives a failed try, and the topics lead where they should.
	const general = await open("/sk/kontakt", { width: 768, height: 1024 });
	const form = about(general);
	await general.getByText("Vrátenie tovaru", { exact: true }).click();
	const withdraw = general.locator("form").getByRole("link", { name: "Odstúpenie od zmluvy" });
	check(
		"returns lead straight to the withdrawal",
		(await withdraw.getAttribute("href")) === "/sk/odstupenie-od-zmluvy",
	);
	await picture(general, "3-temy-768");
	await form.message.fill("Kedy mi vrátite peniaze?");
	await form.name.fill("Jana Príkladová");
	const returns = `vratenie-${run}@example.test`;
	await form.email.fill(returns);
	await cms({ status: 503 });
	await form.send.click();
	await general.getByText("Správu sa nepodarilo odoslať").waitFor();
	check(
		"the topic is still chosen",
		await general.locator('input[name="topic"][value="returns"]').isChecked(),
	);
	await cms({});
	await form.send.click();
	await general.getByText(/Číslo podania: KON-/).waitFor();
	const [second, ...more] = stored(returns);
	check("one KON with its topic", more.length === 0 && second?.topic === "returns", second);

	// 3. A quote for the fridge.
	for (const width of [320, 390, 1440]) {
		const fridge = await open("/sk/pro-user-coolz-83-l", { width, height: 900 });
		check(
			`${width}: the fridge has one way to write to us`,
			(await fridge.getByRole("button", { name: "Opýtať sa na produkt" }).count()) === 0,
		);
		await fridge
			.getByRole("link", { name: /ponuku/i })
			.first()
			.click();
		await fridge.waitForURL(/\/sk\/kontakt#quote=/);
		const card = fridge.getByText("Ponuka pre: Autochladnička PRO-USER CoolZ 83 l (TK20410)");
		await card.first().waitFor();
		const text = await fridge.locator("form:has(textarea)").innerText();
		check(
			`${width}: named once, without topics, an address or a roof`,
			(await card.count()) === 1 && !/typ strechy|Odkaz na produkt|Čoho sa správa/.test(text),
			text,
		);
		check(`${width}: nothing sticks out`, (await overflow(fridge)) <= 0);
		await picture(fridge, `4-ponuka-${width}`);
		if (width !== 390) continue;
		const quote = about(fridge);
		const buyer = `ponuka-${run}@example.test`;
		await quote.name.fill("Jana Príkladová");
		await quote.email.fill(buyer);
		await quote.send.click();
		await fridge.getByText(/Číslo podania: KON-/).waitFor();
		check(
			"the quote is stored with TK20410",
			JSON.stringify(stored(buyer)).includes("TK20410"),
			stored(buyer),
		);
	}

	// 4. The form left open while a restart turns it off, and the page of the build after each restart.
	const old = await open("/sk/kontakt");
	const late = about(old);
	const nobody = `neskoro-${run}@example.test`;
	await old.getByText("Iné", { exact: true }).click();
	await late.message.fill("Správa zo starej karty.");
	await late.name.fill("Jana Príkladová");
	await late.email.fill(nobody);
	await stop();
	stop = await web({ MAKY_CONTACT_FORM_MARKETS: "" });
	await late.send.click();
	const refused = await old.getByRole("alert").filter({ hasText: "Správu sa nepodarilo" }).innerText();
	check(
		"an old card says that the form is off",
		refused.includes("Formulár teraz nie je dostupný."),
		refused,
	);
	check("an old card stores nothing after the switch", stored(nobody).length === 0);
	check("and keeps the words", (await late.message.inputValue()) === "Správa zo starej karty.");
	const off = await open("/sk/kontakt#quote=CoolZ%2083");
	check(
		"switched off: no form, the address of the shop stays",
		(await off.locator("textarea").count()) === 0 &&
			/info@maky\.store/.test(await off.locator("main").innerText()),
	);
	check(
		"switched off: whoever wants a quote is told what to do",
		(await off.getByText("Ponuka pre: CoolZ 83").count()) === 1,
	);
	await stop();
	stop = await web({ MAKY_CONTACT_FORM_MARKETS: "sk" });
	const on = await open("/sk/kontakt");
	check("switched on again: the form is there", (await on.locator("textarea").count()) === 1);
	await picture(on, "5-formular-1440");
	check("no error 500 and no hydration mismatch on the way", complaints.length === 0, complaints);
} finally {
	await stop();
	await cms({});
	await fetch(`${SHOP}/state`, { method: "POST", body: JSON.stringify(before) });
	await browser.close();
}
console.log(failed ? `${failed} failed` : "all hold");
process.exit(failed ? 1 : 0);
