/**
 * The invitation to rate a purchase, from the tick in the checkout to the letter and the page it opens, played
 * in a real browser against the built web, the real CMS and the stand-in for the shop.
 *
 *   HURRY="bash hurry.sh" node scripts/sandbox/reviews/invitation.mjs
 *
 * README.md in this folder says what has to be running. HURRY is a command that makes the waiting jobs of the
 * CMS due at once, all of them or, with one argument, those of one task.
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const WEB = "http://localhost:3100";
const SALEOR = "http://127.0.0.1:3191";
const MAILS = "http://127.0.0.1:3193/sandbox/mails";
const [hurryWith, ...hurryArgs] = process.env.HURRY.split(" ");
const hurry = (task) => execFileSync(hurryWith, [...hurryArgs, ...(task ? [task] : [])]);

let failed = 0;
const check = (what, holds, found = "") => {
	console.log(`${holds ? "ok  " : "FAIL"} ${what}${holds ? "" : ` · ${JSON.stringify(found)}`}`);
	failed += holds ? 0 : 1;
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const eventually = async (read, ms = 25_000) => {
	for (const end = Date.now() + ms; Date.now() < end; await pause(300)) {
		const value = await read();
		if (value) return value;
	}
	return null;
};
const gid = (type, number) => Buffer.from(`${type}:${number}`).toString("base64");
const json = async (url, body) =>
	(await fetch(url, body && { method: "POST", body: JSON.stringify(body) })).json();
const mails = () => json(MAILS);
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();

const run = Date.now() % 1_000_000;
const people = [
	{ name: "yes", email: `ano-${run}@example.test`, taps: 1 },
	{ name: "untouched", email: `prazdne-${run}@example.test`, taps: 0 },
	{ name: "taken back", email: `spat-${run}@example.test`, taps: 2 },
	{ name: "opted out", email: `odhlasim-${run}@example.test`, taps: 1 },
];
// Ids of lines whose base64 ends in "=": a letter carries them percent-encoded.
people.forEach((person, index) =>
	Object.assign(person, { checkout: run * 10 + index, line: run * 10 + index }),
);
const before = await json(`${SALEOR}/state`);
await json(`${SALEOR}/state`, {
	checkouts: [
		...before.checkouts,
		...people.map(({ checkout, line }) => ({
			number: checkout,
			email: null,
			address: null,
			metadata: {},
			lines: [{ number: line, product: 1 }],
		})),
	],
});

const browser = await chromium.launch();
const visitor = async () => {
	const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
	const page = await context.newPage();
	page.setDefaultTimeout(9_000);
	return page;
};

const ADDRESS = {
	Meno: "Jana",
	Priezvisko: "Skúšobná",
	"Ulica a číslo": "Hlavná 1",
	Mesto: "Žilina",
	PSČ: "010 01",
	Telefón: "0912 123 456",
};
async function order({ name, email, taps, checkout }) {
	const page = await visitor();
	try {
		await page.goto(`${WEB}/checkout?checkout=${encodeURIComponent(gid("Checkout", checkout))}`);
		await page
			.getByRole("button", { name: "Odmietnuť všetko" })
			.click({ timeout: 3_000 })
			.catch(() => {});
		const box = page.getByRole("checkbox", { name: /Chcem po doručení dostať e-mail/ });
		await page.getByPlaceholder("E-mailová adresa").fill(email);
		for (const [label, value] of Object.entries(ADDRESS))
			await page.getByLabel(label, { exact: true }).fill(value);
		check(`${name}: the box starts empty`, !(await box.isChecked()));
		for (let tap = 0; tap < taps; tap += 1) await page.getByText("Chcem po doručení dostať").click();
		await page
			.getByRole("button", { name: /Pokračovať na dopravu/ })
			.first()
			.click();
		await page.getByText("Kuriér DEMO").first().waitFor();
		await page
			.getByRole("button", { name: /Pokračovať na platbu/ })
			.first()
			.click();
		await page
			.getByText(/Dobierka/)
			.first()
			.click();
		await page
			.getByRole("button", { name: /Objednať s povinnosťou platby/ })
			.first()
			.click();
		await page.waitForURL(/checkout\/complete/, { timeout: 20_000 });
	} catch (error) {
		await page.screenshot({ path: `/tmp/invitation-${name}.png`, fullPage: true });
		throw error;
	} finally {
		await page.context().close();
	}
}
await Promise.all(people.map(order));

const { orders } = await json(`${SALEOR}/state`);
for (const person of people) {
	person.order = orders.find(({ email }) => email === person.email);
	const { maky_review_invitation: wish, maky_review_invitation_proof: proof } = person.order.metadata;
	const wanted = person.taps === 1 ? "yes" : "no";
	check(
		`${person.name}: the order says ${wanted}`,
		JSON.parse(proof).state === wanted && Boolean(wish) === (wanted === "yes"),
		{ wish, proof },
	);
	check(`${person.name}: without the address`, !`${wish}${proof}`.includes(person.email));
	// The proof belongs to the moment of the order, so both move twenty days back together.
	const at = ago(20);
	const moved = (raw) => raw && JSON.stringify({ ...JSON.parse(raw), at });
	Object.assign(person.order, {
		created: at,
		metadata: {
			...person.order.metadata,
			maky_review_invitation: moved(wish),
			maky_review_invitation_proof: moved(proof),
		},
		status: "FULFILLED",
		delivery: [{ lineId: gid("OrderLine", person.line), at: ago(16), source: "sandbox" }],
	});
}
await json(`${SALEOR}/state`, { orders });

const invited = async () => (await mails()).filter(({ to }) => people.some(({ email }) => email === to));
hurry("reviewInvitations");
await eventually(async () => (hurry(), (await invited()).length >= 2));
await pause(4_000);
hurry();
const letters = await invited();
check(
	"only those who asked for it are invited, once",
	letters
		.map(({ to }) => to)
		.sort()
		.join() === [people[0].email, people[3].email].sort().join(),
	letters.map(({ to }) => to),
);

const linksOf = ({ text }) =>
	(text.match(/https?:\/\/[^\s"<>)]+/g) ?? []).map((link) => link.replace("https://maky.store", WEB));
const mine = linksOf(letters.find(({ to }) => to === people[0].email));
const four = mine.find((link) => link.endsWith(".4"));
check("the link carries the line as the shop knows it", /%3D/.test(four), four?.replace(/#[^&.]+/, "#…"));
const page = await visitor();
await page.goto(four);
await page
	.getByRole("button", { name: "Odmietnuť všetko" })
	.click({ timeout: 3_000 })
	.catch(() => {});
const go = page.getByRole("button", { name: "Pokračovať" });
await go.waitFor({ timeout: 8_000 }).catch(() => {});
if (await go.isVisible().catch(() => false)) await go.click();
const chosen = page.locator("input[type=radio]:checked");
await chosen.first().waitFor({ state: "attached" });
check(
	"four stars are waiting for the customer",
	(await chosen.count()) === 1 && (await chosen.inputValue()) === "4",
);
check("the secret has left the address", !page.url().includes("#") || page.url().endsWith("#"), page.url());
await page.reload();
await page.waitForTimeout(1_000);
check(
	"opening the letter has stored nothing",
	!(await page.locator("main").innerText()).includes("Stiahnuť hodnotenie"),
);

const out = linksOf(letters.find(({ to }) => to === people[3].email)).find((link) =>
	link.includes("/api/reviews/unsubscribe/"),
);
const looked = await fetch(out, { redirect: "manual" });
check("a scanner that only looks at the way out gets nothing done", !looked.ok, looked.status);
const left = await fetch(out, {
	method: "POST",
	body: "List-Unsubscribe=One-Click",
	headers: { "content-type": "application/x-www-form-urlencoded" },
});
check("one click takes the customer off", left.ok, left.status);

await browser.close();
console.log(failed ? `${failed} failed` : "all hold");
process.exit(failed ? 1 : 0);
