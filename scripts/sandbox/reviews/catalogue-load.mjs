/**
 * How long a category waits for "best rated" when a market has 100, 2 000 or 2 001 rated products, what it
 * asks the CMS and the shop for, and what a visitor gets when one page of the shop's answers fails or the CMS
 * is gone.
 *
 *   PGURL=postgres://…/…_test WEB_START='next start -p 3100' node scripts/sandbox/reviews/catalogue-load.mjs
 *
 * It starts the web itself, once per case, so that the first request of a case finds an empty cache; the
 * variables of the web come from this process. The ratings are written straight into the sandbox's own
 * database on this computer and taken out again. Every answer of the shop is held back by 150 ms.
 */
import { execFileSync, spawn } from "node:child_process";

const { PGURL, WEB_START = "node node_modules/next/dist/bin/next start -p 3100" } = process.env;
if (!/@(127\.0\.0\.1|localhost)[:/].*_test$/.test(PGURL ?? ""))
	throw new Error("PGURL: a _test database here");
const WEB = "http://localhost:3100";
const SHOP = "http://127.0.0.1:3191";
const CMS = "http://127.0.0.1:3193";
const sql = (text) =>
	execFileSync("psql", [PGURL, "-v", "ON_ERROR_STOP=1", "-qc", text], {
		stdio: ["ignore", "ignore", "inherit"],
	});
const post = (url, body) => fetch(url, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
const sum = (record) => Object.values(record).reduce((all, each) => all + (each.count ?? each), 0);

const FIRST = 100_000;
const clear = () =>
	sql(`SET session_replication_role = replica;
		DELETE FROM reviews WHERE unique_key LIKE 'load-%'; DELETE FROM review_summaries WHERE summary_key LIKE 'load-%';`);
/** `count` variants with one to nine votes of four and five stars each. */
const seed = (count) =>
	sql(`SET session_replication_role = replica;
		WITH rows AS (SELECT n, ${FIRST} + n AS number FROM generate_series(1, ${count}) AS n), named AS (
			SELECT n, 'variant:' || encode(convert_to('ProductVariant:' || number, 'UTF8'), 'base64') AS subject,
				encode(convert_to('ProductVariant:' || number, 'UTF8'), 'base64') AS variant,
				encode(convert_to('Product:' || number, 'UTF8'), 'base64') AS product FROM rows),
		kept AS (INSERT INTO review_summaries (id, summary_key, market, subject, s4, s5)
			SELECT gen_random_uuid(), 'load-' || n, 'SK', subject, n % 4, 1 + n % 6 FROM named)
		INSERT INTO reviews (id, title, kind, work_state, rating_state, stars, unique_key, subject, variant_id,
			product_id, market, language, submitted_at, instance, order_id, line_id, purchase_id)
		SELECT gen_random_uuid(), 'load', 'product', 'done', 'counted', 5, 'load-' || n, subject, variant,
			product, 'SK', 'sk', now(), 'load', 'load', 'load-' || n, gen_random_uuid() FROM named;`);

const before = await fetch(`${SHOP}/state`).then((r) => r.json());
const products = Array.from({ length: 2_400 }, (_, index) => ({
	number: FIRST + index + 1,
	slug: `load-${index + 1}`,
	name: `Skúšobný nosič ${index + 1}`,
	category: 1,
}));

async function visit(path) {
	await Promise.all([fetch(`${SHOP}/calls`), fetch(`${CMS}/sandbox/asked`)]);
	const started = performance.now();
	const response = await fetch(`${WEB}${path}`);
	const decoder = new TextDecoder();
	let html = "";
	let cardsAfter = null;
	for await (const chunk of response.body) {
		html += decoder.decode(chunk, { stream: true });
		if (cardsAfter === null && /\/sk\/[^"\s]*load-\d/.test(html)) cardsAfter = performance.now() - started;
	}
	const ms = Math.round(performance.now() - started);
	const [shop, cms] = await Promise.all([
		fetch(`${SHOP}/calls`).then((r) => r.json()),
		fetch(`${CMS}/sandbox/asked`).then((r) => r.json()),
	]);
	const matching = shop.RatedCategoryProducts ?? { count: 0, atOnce: 0, bytes: 0 };
	return {
		cardsAfter: cardsAfter && Math.round(cardsAfter),
		ms,
		order: html.includes("Poradie zohľadňuje priemer aj počet"),
		explained: html.includes("Výber podľa hodnotenia teraz nefunguje"),
		cards: new Set(html.match(/\/sk\/[^"\s]*load-\d+/g) ?? []).size,
		cms: sum(cms),
		shop: sum(shop),
		matching: `${matching.count} (naraz ${matching.atOnce}, ${Math.round(matching.bytes / 1024)} kB)`,
	};
}

async function withWeb(run) {
	const [command, ...args] = WEB_START.split(" ");
	const web = spawn(command, args, { stdio: "ignore" });
	try {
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
		return await run();
	} finally {
		const gone = new Promise((resolve) => web.once("exit", resolve));
		web.kill();
		await gone;
	}
}

const LISTING = "/sk/stresne-nosice";
const rows = [];
const note = (what, result) => {
	rows.push({ what, ...result });
	console.log(JSON.stringify({ what, ...result }));
};
try {
	await post(`${SHOP}/state`, { products });
	for (const count of [100, 2_000, 2_001]) {
		clear();
		seed(count);
		await post(`${SHOP}/calls`, { delay: 150 });
		await withWeb(async () => {
			note(`${count}: bežné poradie, prvý`, await visit(LISTING));
			note(`${count}: podľa hodnotenia, prvý`, await visit(`${LISTING}?sort=rating`));
			await new Promise((resolve) => setTimeout(resolve, 1_500));
			note(`${count}: podľa hodnotenia, druhý`, await visit(`${LISTING}?sort=rating`));
			note(`${count}: 4 a viac, prvý`, await visit(`${LISTING}?rating=4`));
		});
	}
	clear();
	seed(2_000);
	await withWeb(async () => {
		await post(`${SHOP}/calls`, { delay: 150, fail: { operation: "RatedCategoryProducts", at: 5 } });
		note("2000: piata dávka zlyhala", await visit(`${LISTING}?sort=rating`));
	});
	await post(`${SHOP}/calls`, { delay: 150 });
	await withWeb(async () => {
		await post(`${CMS}/sandbox/cms`, { status: 503 });
		note("CMS nejde", await visit(`${LISTING}?sort=rating`));
	});
	await withWeb(async () => {
		await post(`${CMS}/sandbox/cms`, { delay: 8_000 });
		note("CMS odpovie za 8 s", await visit(`${LISTING}?sort=rating`));
	});
} finally {
	await post(`${CMS}/sandbox/cms`, {});
	await post(`${SHOP}/calls`, {});
	await post(`${SHOP}/state`, before);
	clear();
}
