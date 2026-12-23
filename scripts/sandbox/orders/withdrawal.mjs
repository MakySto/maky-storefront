/**
 * Withdrawing from one of two sets of order 4821 in a real browser, with the line to the CMS cut at the two
 * worst moments. The customer closes the page and does nothing more; the shop has to finish it by itself.
 *
 *   node scripts/sandbox/orders/withdrawal.mjs <folder for the pictures>
 *
 * Needs the sandbox of scripts/sandbox/reviews/README.md with a CMS that has a published returns-v3 wording,
 * the web started with REVALIDATE_SECRET, and that value here too. Prints one line per check and ends with
 * exit code 1 when one of them does not hold. Takes about two minutes: an attempt has to be a minute old.
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const out = process.argv[2] ?? "/tmp/withdrawal";
mkdirSync(out, { recursive: true });
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const CMS = "http://127.0.0.1:3193";
const sample = JSON.parse(readFileSync(path.join(import.meta.dirname, "orders.json"), "utf8"));
await fetch("http://127.0.0.1:3191/state", { method: "POST", body: JSON.stringify(sample) });

let failed = 0;
const check = (what, holds, seen = "") => {
	if (!holds) failed += 1;
	console.log(`${holds ? "ok  " : "FAIL"} ${what}${holds ? "" : ` | ${String(seen).slice(0, 400)}`}`);
};
const squash = (text) => text.replace(/\s+/g, " ");
const cms = (how) => fetch(`${CMS}/sandbox/cms`, { method: "POST", body: JSON.stringify(how) });
const letters = async () => (await fetch(`${CMS}/sandbox/mails`)).json();
const report = async () =>
	(
		await fetch(`${WEB}/api/internal/withdrawal-attempts`, {
			headers: { authorization: `Bearer ${process.env.REVALIDATE_SECRET}` },
		})
	).json();
/** Letters to the customer, one per accepted notice. */
const confirmations = async (email) => (await letters()).filter(({ to }) => to?.includes(email));

const browser = await chromium.launch();
async function visitor(viewport, signIn = true) {
	const context = await browser.newContext({ viewport, locale: "sk-SK", deviceScaleFactor: 2 });
	// Nothing leaves this computer, whatever a page asks for.
	await context.route(
		(url) => !["localhost", "127.0.0.1"].includes(url.hostname),
		(route) => route.abort(),
	);
	const page = await context.newPage();
	page.setDefaultTimeout(12_000);
	if (signIn) {
		await page.goto(`${WEB}/sk/login`);
		await page.locator('input[type="email"]').first().fill("jana@example.test");
		await page.locator('input[type="password"]').first().fill("sandbox");
		await page.locator('form:has(input[type="password"]) button[type="submit"]').first().click();
		await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 20_000 });
	}
	return { context, page };
}
const press = (page, name) => page.getByRole("button", { name }).click();
const picture = (page, name) => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });

/** From the detail of the order to the review, one of two pieces of the size 205/55 R16. */
async function reviewFromOrder(page, email, shots = "") {
	await page.goto(`${WEB}/sk/account/orders/4821`, { waitUntil: "networkidle" });
	await page
		.getByRole("link", { name: /Odstúpiť od zmluvy/ })
		.first()
		.click();
	const form = page.locator("[data-view]");
	// After a notice the page keeps showing its confirmation until the customer asks for another one.
	const again = page.getByRole("button", { name: "Podať ďalšie oznámenie" });
	const edit = page.getByRole("button", { name: "Upraviť kontakt alebo nákup" });
	await again.or(edit).first().waitFor();
	if (await again.isVisible()) await again.click();
	// The account fills the contact in, so the form begins at the choice. Each notice gets its own address.
	await edit.click();
	await form.getByLabel(/^E-mail/).fill(email);
	await press(page, "Pokračovať na výber");
	const chosen = await form.locator('input[type="radio"]:checked').count();
	await form.getByText("Vybrané položky", { exact: true }).click();
	const line = form.getByRole("checkbox", { name: /205\/55 R16/ });
	const ticked = await form.locator('input[type="checkbox"]:checked').count();
	await line.check();
	const count = form.getByRole("textbox", { name: /Počet kusov.*205\/55 R16/ });
	if (await count.count()) await count.fill("1");
	if (shots) await picture(page, `${shots}-vyber`);
	await press(page, "Skontrolovať odstúpenie");
	await page.getByTestId("review").waitFor();
	if (shots) await picture(page, `${shots}-kontrola`);
	return { preselected: chosen + ticked, text: squash(await form.innerText()) };
}
const confirm = (page) => press(page, "Potvrdiť odstúpenie od zmluvy");

try {
	await cms({});
	const before = (await letters()).length;
	const run = Date.now().toString(36);

	// 1. The plain way.
	const jana = await visitor({ width: 1280, height: 900 });
	const plain = `jana-${run}-a@example.test`;
	const review = await reviewFromOrder(jana.page, plain, "1");
	check("nothing is chosen in advance", review.preselected === 0, review.preselected);
	check(
		"the review says one set of 205/55 R16 and nothing of the other size",
		/1 × Snehové reťaze · 205\/55 R16/.test(review.text) && !review.text.includes("225/45"),
		review.text,
	);
	check(
		"the customer is told that the shop finishes it after a lost connection",
		review.text.includes("dokončíme toto isté oznámenie sami"),
		review.text,
	);
	check("a review alone sends no letter", (await letters()).length === before);
	await confirm(jana.page);
	const number = await jana.page.getByTestId("submission-number").innerText({ timeout: 30_000 });
	check("the confirmed notice has a number", /^ODS-\d{4}-\d{6}$/.test(number), number);
	await picture(jana.page, "1-prijate");
	const mail = (await confirmations(plain))[0]?.text ?? "";
	check("one letter to the customer", (await confirmations(plain)).length === 1);
	check("the letter carries the same number and size", mail.includes(number) && mail.includes("205/55 R16"));
	const told = [review.text, await jana.page.locator("body").innerText(), mail];
	check("the internal code of the line is nowhere", !told.some((text) => text.includes("CFMP")));
	writeFileSync(path.join(out, "1-email.txt"), mail);

	// 2. The CMS stores the notice and nobody hears it. The customer closes the browser.
	const stored = `jana-${run}-b@example.test`;
	await reviewFromOrder(jana.page, stored);
	await cms({ lose: "answer" });
	await confirm(jana.page);
	await jana.page.locator("[data-attempt=uncertain]").waitFor({ timeout: 30_000 });
	const unsure = squash(await jana.page.locator("[data-attempt]").innerText());
	check(
		"after a lost answer it promises to finish and claims nothing",
		unsure.includes("dokončíme ho sami") && !/prijali/.test(unsure),
		unsure,
	);
	await picture(jana.page, "2-neiste");

	// 3. The line is cut before the CMS hears anything: a guest who leaves.
	const guest = await visitor({ width: 390, height: 844 }, false);
	const never = `hostka-${run}@example.test`;
	await cms({});
	await guest.page.goto(`${WEB}/sk/odstupenie-od-zmluvy`, { waitUntil: "networkidle" });
	const form = guest.page.locator("[data-view]");
	await form.getByLabel(/^Meno a priezvisko/).fill("Hostka Skúšobná");
	await form.getByLabel(/^E-mail/).fill(never);
	await form.getByLabel(/^Číslo objednávky alebo opis/).fill("strešný nosič, nákup 5. 12.");
	await press(guest.page, "Pokračovať na výber");
	await form.getByText("Celú objednávku", { exact: true }).click();
	await press(guest.page, "Skontrolovať odstúpenie");
	await guest.page.getByTestId("review").waitFor();
	await picture(guest.page, "3-kontrola-mobil");
	const wide = await guest.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	check("nothing sticks out on a phone", wide <= 0, wide);
	await cms({ lose: "request" });
	await confirm(guest.page);
	await guest.page.locator("[data-attempt=uncertain]").waitFor({ timeout: 30_000 });
	await picture(guest.page, "3-neiste-mobil");
	const guestState = await guest.context.storageState();
	await guest.context.close();
	const waiting = await report();
	check("the operator sees two open notices", waiting.counts?.open === 2, JSON.stringify(waiting));
	check(
		"and nothing that says whose they are",
		!/example|Jana|Hostka|4821/.test(JSON.stringify(waiting)),
		JSON.stringify(waiting),
	);
	check("the guest's letter does not exist yet", (await confirmations(never)).length === 0);
	await cms({});
	await jana.context.close();

	// Nobody is there. The server works.
	const deadline = Date.now() + 150_000;
	let now = waiting;
	while (now.counts?.open !== 0 && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 3000));
		now = await report();
	}
	check("the server finished both by itself", now.counts?.open === 0, JSON.stringify(now));
	check("one letter for the notice that was stored", (await confirmations(stored)).length === 1);
	check("one letter for the notice that never arrived", (await confirmations(never)).length === 1);

	// The guest comes back later, in the same browser.
	const back = await browser.newContext({ storageState: guestState, viewport: { width: 390, height: 844 } });
	const page = await back.newPage();
	await page.goto(`${WEB}/sk/odstupenie-od-zmluvy`, { waitUntil: "networkidle" });
	await press(page, "Overiť stav podania");
	const later = await page.getByTestId("submission-number").innerText({ timeout: 20_000 });
	check("the guest who returns finds the original confirmation", /^ODS-/.test(later), later);
	await picture(page, "4-navrat-mobil");
	check("and sending it again wrote no second letter", (await confirmations(never)).length === 1);
	await back.close();
} finally {
	await cms({});
	await browser.close();
}
console.log(failed ? `${failed} failed` : "all hold");
process.exit(failed ? 1 : 0);
