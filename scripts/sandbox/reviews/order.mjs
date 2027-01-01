/**
 * "Najlepšie hodnotené" and "4 hviezdičky a viac" in a real browser, over a category of three pages:
 *
 *   MAKY_FORMS_HMAC_SECRET=… REVALIDATE_SECRET=… node scripts/sandbox/reviews/order.mjs
 *
 * README.md in this folder says what has to be running. It adds thirty products and signed-in customers with
 * their own orders, rates five products the way the web server does, and takes every rating back at the end.
 */
import { createHmac, randomInt, randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const CMS = process.env.CMS_URL ?? "http://localhost:3190";
/** The origin the CMS trusts for its own people; a CMS with the address of production trusts only that. */
const CMS_ORIGIN = process.env.CMS_ORIGIN ?? CMS;
const SALEOR = "http://127.0.0.1:3191";
const PASSWORD = process.env.CMS_PASSWORD ?? "sandbox-password-only";
const { MAKY_FORMS_HMAC_SECRET: SECRET, REVALIDATE_SECRET } = process.env;
const CATEGORY = "stresne-nosice";
const SHELF = `/sk/${CATEGORY}`;
const PAGE = 12;

let failed = 0;
const same = (what, actual, expected) => {
	const ok = JSON.stringify(actual) === JSON.stringify(expected);
	failed += ok ? 0 : 1;
	console.log(
		ok ? "ok  " : "FAIL",
		what,
		ok ? "" : `\n     ${JSON.stringify(actual)}\n     ${JSON.stringify(expected)}`,
	);
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const post = async (url, body, headers = {}) => {
	const response = await fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json", ...headers },
		body: JSON.stringify(body),
	});
	if (!response.ok) throw new Error(`${url}: HTTP ${response.status} ${await response.text()}`);
	return { headers: response.headers, body: await response.json() };
};
const command = async (operation, body) => {
	const [timestamp, key] = [String(Math.floor(Date.now() / 1000)), randomUUID()];
	const text = JSON.stringify({ version: 1, ...body });
	const purpose = createHmac("sha256", SECRET).update("maky/reviews/v1").digest();
	const answer = await fetch(`${CMS}/api/reviews/v1/${operation}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"X-Maky-Reviews-Timestamp": timestamp,
			"Idempotency-Key": key,
			"X-Maky-Reviews-Signature": createHmac("sha256", purpose)
				.update(`${timestamp}.${operation}.${key}.${text}`)
				.digest("hex"),
		},
		body: text,
	});
	if (!answer.ok) throw new Error(`${operation}: HTTP ${answer.status} ${await answer.text()}`);
	return answer.json();
};

// ── the shelf ────────────────────────────────────────────────────────────────────────────────────────────

const gid = (type, number) => Buffer.from(`${type}:${number}`).toString("base64");
const run = randomInt(1_000, 9_000) * 1_000;
const before = await (await fetch(`${SALEOR}/state`)).json();
const added = Array.from({ length: 30 }, (_, index) => ({
	number: run + index,
	slug: `demo-poradie-${run + index}`,
	name: `Nosič DEMO ${run + index}`,
	category: 1,
}));
const products = [...before.products, ...added];
/** The shop changes its shelf and says so, or the web would show its copy of the old one for five minutes. */
const setShelf = async (all) => {
	await post(`${SALEOR}/state`, { products: all });
	await post(
		`${WEB}/api/revalidate`,
		{ category: { slug: CATEGORY } },
		{ authorization: `Bearer ${REVALIDATE_SECRET}` },
	);
};
await setShelf(products);
const shelf = products.filter(({ category }) => category === 1).map(({ slug }) => slug);
const slugOf = (index) => added[index].slug;

/** One order of one customer; the facts are those the web server sends for somebody who is signed in. */
let customers = 0;
const given = [];
async function rate(index, stars) {
	const number = run + (customers += 1);
	const product = added[index];
	const [order, line, customerId] = [gid("Order", number), gid("OrderLine", number), gid("User", number)];
	const email = `poradie-${number}@example.test`;
	const instance = "127.0.0.1:3191";
	const facts = {
		channel: "sk-eur",
		customerId,
		deliveries: [{ at: "2026-11-30T10:00:00Z", lineId: line, source: "sandbox" }],
		email,
		fulfillments: [{ lines: [{ lineId: line, quantity: 1 }], status: "FULFILLED" }],
		id: order,
		instance,
		invitation: null,
		lines: [
			{
				category: CATEGORY,
				composition: null,
				id: line,
				imageUrl: null,
				name: product.name,
				productId: gid("Product", product.number),
				quantity: 1,
				variantId: gid("ProductVariant", product.number),
				variantName: null,
				vehicle: null,
			},
		],
		number: String(number),
		placedAt: "2026-11-25T10:00:00Z",
		replaces: null,
		status: "FULFILLED",
	};
	const actor = { type: "account", customerId, email, instance, orders: [facts] };
	const { purchases } = await command("eligibility", { actor });
	const { choice } = purchases[0].lines[0].product;
	const { results } = await command("submissions", { actor, entries: [{ choice, stars }], language: "sk" });
	given.push({ actor, id: results[0].id });
}

const cookie = (
	await post(`${CMS}/api/users/login`, { email: "admin@example.test", password: PASSWORD })
).headers
	.get("set-cookie")
	.split(";")[0];
const staff = { cookie, origin: CMS_ORIGIN, "sec-fetch-site": "same-origin" };
const switchOrder = (markets) => post(`${CMS}/api/globals/review-settings`, { sorting: markets }, staff);
/** Until the CMS has told the web about every change; it sends a few at a time, and forty votes are many. */
async function webIsTold() {
	for (const end = Date.now() + 360_000; Date.now() < end; await pause(1_000)) {
		const url = `${CMS}/api/web-updates?where[state][equals]=pending&limit=1&depth=0`;
		if ((await (await fetch(url, { headers: staff })).json()).totalDocs === 0) return;
	}
	throw new Error("The CMS did not tell the web in time.");
}

// ── the visitor ──────────────────────────────────────────────────────────────────────────────────────────

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
page.setDefaultTimeout(15_000);
const open = async (query = "") => {
	await page.goto(WEB + SHELF + query, { waitUntil: "load" });
	await page
		.getByRole("button", { name: "Odmietnuť všetko" })
		.click({ timeout: 1_000 })
		.catch(() => {});
	await page.locator("article a[href]").first().waitFor();
};
const cards = () =>
	page
		.locator("article")
		.evaluateAll((all) =>
			all.map((each) => new URL(each.querySelector("a[href]").href).pathname.split("/").at(-1)),
		);
const nextPage = async () => {
	const address = await page
		.locator('a[href*="cursor="][href*="direction=next"]')
		.first()
		.getAttribute("href");
	await open(new URL(address, WEB).search);
};
const orders = () => page.locator("select").first().locator("option").allTextContents();

try {
	const plain = shelf.slice(0, PAGE);
	await open();
	same("the usual order", await cards(), plain);
	same(
		"without a rating nothing about ratings is offered",
		(await orders()).includes("Najlepšie hodnotené"),
		false,
	);

	// Six votes with the mean 4.83, one five, the exact four, 3.75 and one two.
	for (const stars of [5, 5, 5, 5, 5, 4]) await rate(28, stars);
	await rate(3, 5);
	await rate(20, 4);
	for (const stars of [4, 4, 4, 3]) await rate(11, stars);
	await rate(7, 2);
	await webIsTold();

	const ranked = [28, 3, 20, 11, 7].map(slugOf);
	const rest = shelf.filter((slug) => !ranked.includes(slug));
	await open();
	same("the usual order stays as it was", await cards(), plain);
	await page.locator("select").first().selectOption({ label: "Najlepšie hodnotené" });
	await page.waitForURL(/sort=rating/);
	await page.getByText("Produkty bez hodnotenia nájdete na konci.").waitFor();
	const walked = await cards();
	same("the best rated of the whole category are first", walked.slice(0, ranked.length), ranked);
	while (walked.length < shelf.length) {
		await nextPage();
		walked.push(...(await cards()));
	}
	const back = [await cards()];
	for (let step = 0; step < 2; step++) {
		const address = await page
			.locator('a[href*="cursor="][href*="direction=prev"]')
			.first()
			.getAttribute("href");
		await open(new URL(address, WEB).search);
		back.unshift(await cards());
	}
	same("and the same three pages on the way back", back.flat(), walked);
	same("three pages hold every product once", walked, [...ranked, ...rest]);

	await open("?rating=4");
	same("four and more leaves 3.75 and 2 out", (await cards()).sort(), ranked.slice(0, 3).sort());
	await page.getByText("Filter počíta s presným priemerom").waitFor();
	const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
	same("a filtered address names the shelf as the page", canonical.endsWith(SHELF), true);
	await open("?rating=4&sort=rating");
	same("the filter and the order together", await cards(), ranked.slice(0, 3));

	await switchOrder([]);
	await webIsTold();
	await open("?rating=4&sort=rating");
	same("switched off, an old address shows the whole shelf in its usual order", await cards(), plain);
	same("and nothing offers the order", (await orders()).includes("Najlepšie hodnotené"), false);
} finally {
	await switchOrder(["SK"]);
	for (const { actor, id } of given) await command("mine/withdraw", { actor, id });
	await webIsTold();
	await setShelf(before.products);
	await browser.close();
}
console.log(failed ? `${failed} failed` : `Everything held, ${PAGE} products a page.`);
process.exit(failed ? 1 : 0);
