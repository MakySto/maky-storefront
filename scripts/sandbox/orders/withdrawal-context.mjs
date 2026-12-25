/**
 * The withdrawal form keeps to the purchase the customer came from, in a real browser: two tabs with two
 * orders, a list without a silent choice, somebody else's order, a sign-out and another sign-in half way,
 * numbers of pieces that make no sense, and the entry of a guest. Nothing is confirmed here, so at the end the
 * CMS must have written no letter.
 *
 *   node scripts/sandbox/orders/withdrawal-context.mjs <folder for the pictures>
 *
 * Needs the sandbox of scripts/sandbox/reviews/README.md with a CMS that has a published returns-v3 wording.
 * Prints one line per check and ends with exit code 1 when one of them does not hold.
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const out = process.argv[2] ?? "/tmp/withdrawal-context";
mkdirSync(out, { recursive: true });
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const CMS = "http://127.0.0.1:3193";
const sample = JSON.parse(readFileSync(path.join(import.meta.dirname, "orders.json"), "utf8"));
// 121 orders of Jana's, as in journey.mjs, so that the oldest one is beyond the first hundred.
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
await fetch("http://127.0.0.1:3191/state", { method: "POST", body: JSON.stringify({ ...sample, orders }) });

let failed = 0;
const check = (what, holds, seen = "") => {
	if (!holds) failed += 1;
	console.log(`${holds ? "ok  " : "FAIL"} ${what}${holds ? "" : ` | ${String(seen).slice(0, 400)}`}`);
};
const squash = (text) => text.replace(/\s+/g, " ");
const letters = async () => (await (await fetch(`${CMS}/sandbox/mails`)).json()).length;

const browser = await chromium.launch();
async function visitor(email) {
	const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "sk-SK" });
	// Nothing leaves this computer, whatever a page asks for.
	await context.route(
		(url) => !["localhost", "127.0.0.1"].includes(url.hostname),
		(route) => route.abort(),
	);
	context.setDefaultTimeout(12_000);
	if (email) await signIn(await context.newPage(), email);
	return context;
}
async function signIn(page, email) {
	await page.goto(`${WEB}/sk/login`);
	await page.locator('input[type="email"]').first().fill(email);
	await page.locator('input[type="password"]').first().fill("sandbox");
	await page.locator('form:has(input[type="password"]) button[type="submit"]').first().click();
	await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 20_000 });
	await page.close();
}
const press = (page, name) => page.getByRole("button", { name, exact: true }).first().click();
const says = async (page) => squash(await page.locator("[data-view]").innerText());
const review = (page) => page.getByTestId("review");
/** The form of an order, opened by the link on its detail. It begins at the choice of the goods. */
async function fromOrder(context, number) {
	const page = await context.newPage();
	await page.goto(`${WEB}/sk/account/orders/${number}`, { waitUntil: "networkidle" });
	await page
		.getByRole("link", { name: /Odstúpiť od zmluvy/ })
		.first()
		.click();
	await page.getByRole("button", { name: "Skontrolovať odstúpenie" }).waitFor();
	return page;
}

try {
	const before = await letters();
	const jana = await visitor("jana@example.test");

	// Two orders in two tabs, worked on in turns.
	const older = await fromOrder(jana, 4809);
	const newer = await fromOrder(jana, 4821);
	check(
		"the tab of ORD-4809 names ORD-4809",
		/ORD-4809/.test(await says(older)) && !/4821/.test(await says(older)),
	);
	check(
		"the tab of ORD-4821 names ORD-4821",
		/ORD-4821/.test(await says(newer)) && !/4809/.test(await says(newer)),
	);
	check("no scope is chosen", (await newer.locator('[data-view] input[type="radio"]:checked').count()) === 0);
	await press(newer, "Skontrolovať odstúpenie");
	check("without a scope there is no review", (await review(newer).count()) === 0);

	await older.getByText("Vybrané položky", { exact: true }).click();
	const twins = older.locator('[data-view] input[type="checkbox"]');
	check("two lines with one code stay two lines", (await twins.count()) === 2, await twins.count());
	await twins.nth(1).check();
	await newer.getByText("Vybrané položky", { exact: true }).click();
	await newer.getByRole("checkbox", { name: /205\/55 R16/ }).check();

	// Two pieces were bought. What is not one or two of them is refused, never corrected.
	const pieces = newer.getByRole("textbox", { name: /Počet kusov.*205\/55 R16/ });
	for (const wrong of ["0", "-1", "1,5", "3", "", "dva"]) {
		await pieces.fill(wrong);
		await press(newer, "Skontrolovať odstúpenie");
		const text = await says(newer);
		check(
			`"${wrong}" pieces are refused with a reason`,
			(await review(newer).count()) === 0 && /Zadajte|Kúpili ste/.test(text),
			text,
		);
		const kept = await pieces.inputValue();
		check(`"${wrong}" is not turned into another number`, kept === wrong, kept);
	}
	await newer.screenshot({ path: path.join(out, "pocet.png"), fullPage: true });
	await pieces.fill("1");
	await press(newer, "Skontrolovať odstúpenie");
	await review(newer).waitFor();
	const one = await says(newer);
	check(
		"one of two sets, the right size",
		/1 × Snehové reťaze · 205\/55 R16/.test(one) && !/225\/45/.test(one),
		one,
	);
	await press(newer, "Späť");
	check("going back keeps the number", (await pieces.inputValue()) === "1", await pieces.inputValue());
	await press(older, "Skontrolovať odstúpenie");
	await review(older).waitFor();
	const other = squash(await review(older).innerText());
	check(
		"the other tab still speaks of its own order",
		/4809/.test(other) && !/4821|205\/55/.test(other),
		other,
	);

	// Another purchase in one tab throws the goods of the first away, there and nowhere else.
	await press(newer, "Upraviť kontakt alebo nákup");
	await press(newer, "Zmeniť objednávku");
	const list = newer.locator("[data-view] select");
	await list.waitFor();
	const choice = await list.evaluate((e) => e.selectedOptions[0].text);
	check("after „Zmeniť objednávku“ nothing is chosen", /Vyberte objednávku/.test(choice), choice);
	await list.selectOption({
		label: (await list.locator("option", { hasText: "ORD-4822" }).innerText()).trim(),
	});
	await press(newer, "Pokračovať na výber");
	await newer.getByRole("button", { name: "Skontrolovať odstúpenie" }).waitFor();
	const changed = await says(newer);
	check(
		"the goods of the first order are gone",
		/ORD-4822/.test(changed) && !/205\/55|4821/.test(changed),
		changed,
	);
	check(
		"and the scope with them",
		(await newer.locator('[data-view] input[type="radio"]:checked').count()) === 0,
	);
	check("the review in the other tab stands", /4809/.test(await review(older).innerText()));
	await newer.close();
	await older.close();

	// The general entry, and an order beyond the first hundred.
	const general = await jana.newPage();
	await general.goto(`${WEB}/sk/odstupenie-od-zmluvy`, { waitUntil: "networkidle" });
	const picker = general.locator("[data-view] select");
	await picker.waitFor();
	const first = await picker.evaluate((e) => e.selectedOptions[0].text);
	check("the general entry chooses no order", /Vyberte objednávku/.test(first), first);
	check(
		"and offers to describe the purchase",
		(await picker.locator("option", { hasText: "ručne" }).count()) === 1,
	);
	let pages = 0;
	while ((await picker.locator("option", { hasText: "ORD-4702" }).count()) === 0 && pages < 8) {
		const had = await picker.locator("option").count();
		await press(general, "Zobraziť staršie objednávky");
		await general.waitForFunction(
			(n) => document.querySelectorAll("[data-view] select option").length > n,
			had,
		);
		pages += 1;
	}
	check(
		"the oldest of 121 orders can be reached in the list",
		(await picker.locator("option", { hasText: "ORD-4702" }).count()) === 1,
	);
	await general.close();
	const oldest = await fromOrder(jana, 4702);
	check("and from its own detail", /ORD-4702/.test(await says(oldest)));
	await oldest.close();

	// Somebody else's order, by its address and by its id.
	const eva = await visitor("eva@example.test");
	const foreign = await eva.newPage();
	await foreign.goto(`${WEB}/sk/account/orders/4821`, { waitUntil: "networkidle" });
	const seen = squash(await foreign.locator("body").innerText());
	check("Eva does not see Jana's order", !/Snehové reťaze|205\/55|Príkladová/.test(seen), seen);
	const id = Buffer.from("Order:4821").toString("base64");
	const asked = await foreign.evaluate(
		async ([channel, orderId]) => {
			const answer = await fetch("/api/withdrawal", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ ask: "order", channel, orderId }),
			});
			return { status: answer.status, text: await answer.text() };
		},
		["sk-eur", id],
	);
	check(
		"and asking for it by its id gives nothing of it",
		!/Snehové|205\/55|ORD-4821|Príkladová/.test(asked.text),
		JSON.stringify(asked),
	);
	await eva.close();

	// The sign-in ends between the choice and the review: no silent change to a notice by hand.
	const leaving = await fromOrder(jana, 4821);
	await leaving.getByText("Vybrané položky", { exact: true }).click();
	await leaving.getByRole("checkbox", { name: /225\/45 R17/ }).check();
	const signedIn = await jana.cookies();
	await jana.clearCookies();
	await press(leaving, "Skontrolovať odstúpenie");
	await leaving.waitForTimeout(2500);
	const stopped = await says(leaving);
	check("after the sign-in ended there is no review", (await review(leaving).count()) === 0, stopped);
	check(
		"the customer is told and offered to go on by hand",
		/ručne/.test(stopped) && !/prijali/.test(stopped),
		stopped,
	);
	await leaving.screenshot({ path: path.join(out, "odhlasenie.png"), fullPage: true });
	await press(leaving, "Pokračovať ručne");
	await leaving.waitForTimeout(600);
	const fields = await leaving
		.locator("[data-view] input")
		.evaluateAll((all) => all.filter((e) => e.tabIndex >= 0).map((e) => e.value));
	check(
		"by hand, the order and the goods stay described",
		/4821/.test(fields.join("|") + (await says(leaving))),
		fields,
	);
	check("without an internal id", !/T3JkZXI|Order:|OrderLine/.test(fields.join("|")), fields);

	// Somebody else signs in, in another tab, while a filled form of Jana's is open.
	await jana.addCookies(signedIn);
	const left = await fromOrder(jana, 4821);
	await left.getByText("Celú objednávku", { exact: true }).click();
	await jana.clearCookies();
	await signIn(await jana.newPage(), "eva@example.test");
	await left.evaluate(() => window.dispatchEvent(new Event("focus")));
	await left.waitForTimeout(1500);
	const after = squash(await left.locator("main").innerText());
	check(
		"the form shows Eva nothing of Jana's order",
		!/Snehové reťaze|205\/55|Príkladová|jana@/.test(after),
		after,
	);
	await left.screenshot({ path: path.join(out, "iny-ucet.png"), fullPage: true });
	await jana.close();

	// A guest comes by the link in the footer.
	const guest = await visitor();
	const page = await guest.newPage();
	await page.goto(`${WEB}/sk`, { waitUntil: "domcontentloaded" });
	await page
		.getByRole("contentinfo")
		.getByRole("link", { name: /Odstúpiť od zmluvy/ })
		.click();
	const form = page.locator("[data-view]");
	await form.getByLabel(/^Meno a priezvisko/).fill("Test Hosť");
	await form.getByLabel(/^E-mail/).fill("host@example.test");
	await form.getByLabel(/^Číslo objednávky/).fill("nosič, nákup 5. 12.");
	await press(page, "Pokračovať na výber");
	await form.getByText("Celú objednávku", { exact: true }).click();
	await press(page, "Skontrolovať odstúpenie");
	await review(page).waitFor();
	const guestSays = squash(await review(page).innerText());
	check("a guest gets to the review without signing in", /nosič, nákup 5\. 12\./.test(guestSays), guestSays);
	await page.goto(`${WEB}/de/widerruf`, { waitUntil: "domcontentloaded" }).catch(() => {});
	check("another market has no Slovak form", (await page.locator("[data-view]").count()) === 0);

	check("nothing was sent all the way", (await letters()) === before);
} catch (error) {
	check("the run reached its end", false, error);
} finally {
	await browser.close();
}
console.log(failed ? `${failed} FAILED` : "all hold");
process.exit(failed ? 1 : 0);
