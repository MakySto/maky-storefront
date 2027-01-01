/**
 * The scenarios S01, S02, S03 and S14 of the assignment, played in a real browser against the built web, the
 * real CMS and its PostgreSQL. Customers do what customers do: they ask for a link, open the letter and fill
 * in the form. What the pages then print is written down as it is; the comparison comes afterwards.
 *
 *   node scripts/sandbox/reviews/journey.mjs <scenarios.json> <results.json>
 *
 * README.md in this folder says what has to be running. The CMS must have no public rating at the start; at
 * the end of each scenario the customer takes everything back, so the next one starts empty again.
 */
import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const [scenariosFile, resultsFile] = process.argv.slice(2);
if (!scenariosFile || !resultsFile) {
	console.error("Usage: node scripts/sandbox/reviews/journey.mjs <scenarios.json> <results.json>");
	process.exit(2);
}
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const { order: purchase, scenarios } = JSON.parse(readFileSync(scenariosFile, "utf8"));
const inputOf = (id) => scenarios.find((scenario) => scenario.id === id).input;

const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const CMS = process.env.CMS_URL ?? "http://localhost:3190";
/** The origin the CMS trusts for its own people; a CMS with the address of production trusts only that. */
const CMS_ORIGIN = process.env.CMS_ORIGIN ?? CMS;
const SALEOR = "http://127.0.0.1:3191";
const SERVICES = "http://127.0.0.1:3193";
const REVALIDATE_SECRET = process.env.REVALIDATE_SECRET;
const PASSWORD = process.env.CMS_PASSWORD ?? "sandbox-password-only";
const SET_A = "demo-nosic-skoda-octavia";
const SET_B = "demo-nosic-bmw-5";

const fail = (message) => {
	throw new Error(message);
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const eventually = async (what, read, ms = 90_000) => {
	for (const end = Date.now() + ms; Date.now() < end; await pause(300)) {
		const value = await read();
		if (value) return value;
	}
	return fail(`Waited in vain for ${what}.`);
};
const post = async (url, body, headers = {}) => {
	const response = await fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json", ...headers },
		body: JSON.stringify(body),
	});
	return {
		status: response.status,
		headers: response.headers,
		body: await response.json().catch(() => null),
	};
};

// ── the shop and the desk ────────────────────────────────────────────────────────────────────────────────

const run = randomInt(100_000, 1_000_000);
const gid = (type, number) => Buffer.from(`${type}:${number}`).toString("base64");
const shop = async () => (await fetch(`${SALEOR}/state`)).json();

/** The same purchase as in the assignment, once for each scenario. */
async function buy(index) {
	const number = run * 10 + index;
	const email = `nakup-${number}@example.test`;
	const line = {
		number,
		product: 1,
		quantity: purchase.quantity,
		vehicle: purchase.subjects["set-a"].vehicle,
	};
	const { orders } = await shop();
	await post(`${SALEOR}/state`, {
		orders: [...orders, { number, email, lines: [line], created: "2026-11-25T10:00:00Z" }],
	});
	return { number: String(number), email, id: gid("Order", number) };
}

/** What the set of `product` is made of, told to the web the way the shop tells it. */
async function setBars(product, slug, component) {
	const { products } = await shop();
	const row = products.find(({ number }) => number === product);
	const before = row.composition;
	const composition = JSON.parse(before);
	composition.versions[0].components = composition.versions[0].components.map((each) =>
		each.role === "bars" ? { ...each, ...component, id: component.model, label: undefined } : each,
	);
	await replace(JSON.stringify(composition));
	return () => replace(before);

	async function replace(value) {
		await post(`${SALEOR}/state`, {
			products: products.map((each) => (each === row ? { ...each, composition: value } : each)),
		});
		const told = await post(
			`${WEB}/api/revalidate`,
			{ product: { slug } },
			{ authorization: `Bearer ${REVALIDATE_SECRET}` },
		);
		if (told.status !== 200) fail(`The web did not take the change of a product: ${told.status}`);
	}
}

const signIn = async (email) => {
	const answer = await post(`${CMS}/api/users/login`, { email, password: PASSWORD });
	const cookie = answer.headers.get("set-cookie")?.split(";")[0] ?? fail(`${email} cannot sign in.`);
	const headers = { cookie, origin: CMS_ORIGIN, "sec-fetch-site": "same-origin" };
	return {
		get: async (url) => {
			const response = await fetch(`${CMS}/api/${url}`, { headers });
			return response.ok ? response.json() : fail(`${url}: HTTP ${response.status}`);
		},
		post: (url, body) => post(`${CMS}/api/${url}`, body, headers),
	};
};
const desk = await signIn("moderator@example.test");
/** Whose order it was is for the administrator alone, so only they can look the records up by it. */
const admin = await signIn("admin@example.test");
const where = (field, value) => `where[${field}][equals]=${encodeURIComponent(value)}&depth=0&limit=50`;
const reviewsOf = async (order) => (await admin.get(`reviews?${where("orderId", order.id)}`)).docs;
/** Who asked for help is on the page of the case only, so every case is opened. */
async function helpCasesOf(order) {
	const { docs } = await desk.get(`review-cases?${where("kind", "help")}`);
	const opened = await Promise.all(docs.map(({ id }) => desk.get(`review-cases/${id}/desk`)));
	return opened.filter(({ email }) => email === order.email).length;
}

/** Publishes every text of the order and returns the requests as they went out. */
async function approveTexts(order) {
	const sent = [];
	for (const { id, kind, textState } of await reviewsOf(order)) {
		if (textState !== "waiting") continue;
		const { version } = await desk.get(`reviews/${id}/desk`);
		const request = { url: `reviews/${id}/desk`, body: { action: "approve", parts: ["text"], version } };
		const { status } = await desk.post(request.url, request.body);
		if (status !== 200) fail(`A text was not published: ${status}`);
		sent.push({ kind, ...request });
	}
	return sent;
}

/** Until the CMS has told the web about everything that has changed. */
const webIsTold = () =>
	eventually(
		"the CMS to tell the web",
		async () => (await desk.get(`web-updates?${where("state", "pending")}`)).totalDocs === 0,
	);

// ── the customer ─────────────────────────────────────────────────────────────────────────────────────────

const browser = await chromium.launch();
const visitor = async () => {
	const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
	const page = await context.newPage();
	page.setDefaultTimeout(15_000);
	return page;
};
const open = async (page, address) => {
	await page.goto(address.startsWith("http") ? address : WEB + address, { waitUntil: "domcontentloaded" });
	await page
		.getByRole("button", { name: "Odmietnuť všetko" })
		.click({ timeout: 1_500 })
		.catch(() => {});
};

async function askForLink(order) {
	const page = await visitor();
	await open(page, "/sk/hodnotenie");
	await page.getByLabel("Číslo objednávky").fill(order.number);
	await page.getByLabel("E-mail z objednávky").fill(order.email);
	await page.getByRole("button", { name: "Poslať odkaz" }).click();
	return page;
}

async function openLetter(page, order) {
	const letter = await eventually(`the letter for ${order.email}`, async () =>
		(await (await fetch(`${SERVICES}/sandbox/mails`)).json()).find(({ to }) => to === order.email),
	);
	const link =
		/https:\/\/maky\.store(\/sk\/hodnotenie#[^\s"<>]+)/.exec(letter.text)?.[1] ??
		fail("The letter has no link.");
	// Only the fragment differs from the open page, so a plain goto would not load anything.
	await page.goto("about:blank");
	await open(page, link);
	await page.getByRole("button", { name: "Pokračovať" }).click();
	await page.getByText("Ako hodnotíte túto zostavu?").waitFor();
}

/**
 * Fills in the three ratings of the assignment and sends them. With `lost` the same request arrives twice and
 * neither answer gets back, as on a train: the form then has to find out by itself what was stored.
 */
async function submit(page, { lost = false } = {}) {
	const [set, bars, store] = purchase.submission.entries;
	const stars = (question, count) =>
		page
			.locator("fieldset")
			.filter({ hasText: question })
			.getByRole("radio")
			.nth(count - 1)
			.check({ force: true });
	await stars("Ako hodnotíte túto zostavu?", set.stars);
	await page.getByRole("button", { name: "Doplniť skúsenosť" }).first().click();
	await page.getByLabel("Čo by mal vedieť").first().fill(set.text);
	await stars("Ako hodnotíte samotné priečniky?", bars.stars);
	await page.getByLabel("Čo poviete na samotné priečniky?").fill(bars.text);
	await stars("Ako sa vám nakupovalo na MAKY.STORE?", store.stars);
	await page.getByLabel("Chcem, aby ste sa mi ozvali").check();
	await page.getByLabel("S čím vám môžeme pomôcť?").fill(purchase.submission.privateHelp);
	await page.getByLabel("Produkt som dostal a vyskúšal").check();

	const arrived = [];
	if (lost)
		await page.route("**/sk/hodnotenie*", async (route) => {
			if (route.request().method() !== "POST" || arrived.length) return route.continue();
			for (let time = 0; time < 2; time += 1) arrived.push((await route.fetch()).status());
			return route.abort();
		});
	await page.getByRole("button", { name: /^Odoslať hodnoten/ }).click();
	await page.getByRole("heading", { name: "Ďakujeme" }).waitFor();
	await page.getByRole("button", { name: "Moje hodnotenia" }).click();
	await page
		.getByRole("button", { name: /^Stiahnuť hodnotenie/ })
		.first()
		.waitFor();
	if (lost && arrived.join() !== "200,200") fail(`The attempt was to arrive twice: ${arrived}`);
}

async function withdraw(page, which = /^Stiahnuť hodnotenie/) {
	const buttons = page.getByRole("button", { name: which });
	const before = await buttons.count();
	if (!before) return false;
	await buttons.first().click();
	const yes = page.getByRole("button", { name: "Áno, stiahnuť" });
	await yes.click();
	await yes.waitFor({ state: "detached" });
	await eventually("one rating to go", async () => (await buttons.count()) === before - 1, 15_000);
	return true;
}

// ── what a stranger sees ─────────────────────────────────────────────────────────────────────────────────

const number = (text) => Number(text.replace(",", "."));
const aggregates = async (page) =>
	(await page.locator('script[type="application/ld+json"]').allTextContents()).flatMap((text) => {
		const found = [];
		JSON.parse(text, (key, value) => {
			if (key === "aggregateRating") found.push(value);
			return value;
		});
		return found;
	});

async function readProduct(page, address) {
	await open(page, address);
	// The line under the name says one of three things; anything else is not an answer.
	const line = page
		.getByText(/z 5 · \d+ hodnoten|zatiaľ nemá hodnotenie$|sa teraz nepodarilo načítať\.$/)
		.first();
	await line.waitFor();
	await page.waitForLoadState("load");
	const words = (await line.innerText()).replace(/\s+/g, " ");
	const [, mean, count] = /(\d,\d) z 5 · (\d+) hodnoten/.exec(words) ?? [];
	const [bars, store] = await Promise.all(
		[page.locator("#priecniky"), page.getByText("Náš obchod hodnotia zákazníci")].map(async (part) =>
			(await part.count()) ? number(/(\d,\d) z 5/.exec(await part.first().innerText())[1]) : null,
		),
	);
	return {
		state: words.includes("nepodarilo") ? "unavailable" : "ok",
		own: mean
			? { count: Number(count), mean: number(mean) }
			: words.includes("nemá")
				? { count: 0, mean: null }
				: { count: null, mean: null },
		bars,
		store,
		aggregates: await aggregates(page),
	};
}

/** The number on the card of a list; the first look may come before the stars, the second one has them. */
async function readCards(page) {
	for (let look = 0; look < 2; look += 1) await open(page, "/sk/stresne-nosice");
	const card = async (slug) => {
		const article = page
			.locator("article")
			.filter({ has: page.locator(`a[href*="${slug}"]`) })
			.first();
		await article.waitFor();
		const mean = /(\d,\d) z 5/.exec(await article.innerText())?.[1];
		return mean ? number(mean) : null;
	};
	return { a: await card(SET_A), b: await card(SET_B) };
}

async function everything() {
	const page = await visitor();
	const a = await readProduct(page, `/sk/${SET_A}`);
	const b = await readProduct(page, `/sk/${SET_B}`);
	const cards = await readCards(page);
	await page.context().close();
	return { a, b, cards };
}

async function answerOf(order) {
	const { a, b, cards } = await everything();
	// "B has none" is worth something only while the same page elements work for A.
	if (
		cards.a !== a.own.mean ||
		a.aggregates.length !== 1 ||
		Number(a.aggregates[0].ratingValue) !== a.own.mean
	)
		fail(`Set A does not show its own rating everywhere: ${JSON.stringify({ a, cards })}`);
	if (a.store !== b.store) fail("The two pages do not agree on the shop.");
	return {
		setA: a.own,
		setB: b.own,
		barsUnderA: a.bars,
		barsUnderB: b.bars,
		shop: a.store,
		cardBMean: cards.b,
		jsonLdBHasAggregate: b.aggregates.length > 0,
		helpCases: await helpCasesOf(order),
	};
}

// ── the scenarios ────────────────────────────────────────────────────────────────────────────────────────

const results = [];
const note = (id, actual, more = "") => {
	results.push({ id, actual });
	console.log(id, JSON.stringify(actual), more);
};
const steps = (id, ...expected) => {
	// The file says what happens in a scenario. When it changes, this script has to change with it.
	if (inputOf(id).actions.join() !== expected.join()) fail(`${id} has other steps than this script plays.`);
};
const emptyAgain = async (page) => {
	while (await withdraw(page));
	await webIsTold();
	await page.context().close();
};

try {
	if (!REVALIDATE_SECRET) fail("REVALIDATE_SECRET has to be the one the web runs with.");
	const start = await everything();
	if (start.a.own.count !== 0 || start.b.own.count !== 0 || start.a.bars !== null || start.a.store !== null)
		fail(`There are ratings already, start with an empty database: ${JSON.stringify(start)}`);

	const orders = [];
	for (const index of [1, 2, 3]) orders.push(await buy(index));
	const pages = [];
	for (const order of orders) pages.push(await askForLink(order));
	const play = async (index) => {
		await openLetter(pages[index], orders[index]);
		return [orders[index], pages[index]];
	};

	{
		steps("S01", "submit", "retrySameAttempt", "approveTexts", "read");
		const [order, page] = await play(0);
		await submit(page, { lost: true });
		await approveTexts(order);
		await webIsTold();
		note("S01", await answerOf(order), `${(await reviewsOf(order)).length} ratings stored`);
		await emptyAgain(page);
	}
	{
		steps(
			"S02",
			"submit",
			"approveTexts",
			"warmBothPages",
			"withdrawBars",
			"replayOldPublish",
			"anonymousRead",
		);
		const [order, page] = await play(1);
		await submit(page);
		const published = await approveTexts(order);
		await webIsTold();
		const warm = await everything();
		if (warm.a.bars === null || warm.b.bars === null) fail("The bars were not on both pages before.");
		await withdraw(page, /^Stiahnuť hodnotenie\s*: (Priečniky )?DEMO P/);
		const old = published.find(({ kind }) => kind === "part") ?? fail("The bars were not published.");
		const replayed = await desk.post(old.url, old.body);
		await webIsTold();
		note("S02", await answerOf(order), `the old publication answered ${replayed.status}`);
		await emptyAgain(page);
	}
	{
		steps("S03", "submit", "approveTexts", "replaceComponentOfBWithBarsQ", "anonymousRead");
		const [order, page] = await play(2);
		await submit(page);
		await approveTexts(order);
		await webIsTold();
		const undo = await setBars(2, SET_B, purchase.components["bars-q"]);
		note("S03", await answerOf(order));
		await undo();
		await emptyAgain(page);
	}
	{
		const { oldSaleorRating, summaryResponseStatus } = inputOf("S14");
		// A product nobody has looked at yet, so nothing about it can come from a cache.
		const { products } = await shop();
		const product = { number: run, slug: `demo-novinka-${run}`, name: `Novinka DEMO ${run}`, category: 1 };
		await post(`${SALEOR}/state`, { products: [...products, { ...product, rating: oldSaleorRating }] });
		await post(`${SERVICES}/sandbox/cms`, { status: summaryResponseStatus });
		try {
			const page = await visitor();
			const { state, own, aggregates: found } = await readProduct(page, `/sk/${product.slug}`);
			await page.getByRole("button", { name: "Pridať do košíka" }).first().click();
			const inCart = await page
				.getByRole("dialog")
				.filter({ hasText: "Váš košík" })
				.getByText(product.name)
				.first()
				.waitFor()
				.then(
					() => true,
					() => false,
				);
			note("S14", { state, ...own, jsonLdHasAggregate: found.length > 0, canAddToCart: inCart });
		} finally {
			await post(`${SERVICES}/sandbox/cms`, { status: null });
		}
	}
} catch (error) {
	for (const [index, page] of browser
		.contexts()
		.flatMap((context) => context.pages())
		.entries())
		await page.screenshot({ path: `${resultsFile}.${index}.png`, fullPage: true }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	writeFileSync(path.resolve(resultsFile), `${JSON.stringify({ version: 1, results }, null, 2)}\n`);
}
