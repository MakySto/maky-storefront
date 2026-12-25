import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A flood like 2026-12-25, played through the real Saleor client in virtual time: what a customer who comes
 * while a robot walks thousands of different product pages gets, with the line unbounded (before), and with
 * what is there now. Six slots, 0.5 s a read (the server's own measurement), about 70 robot pages a second.
 *
 * Every customer page here is a cold render (all its reads go to Saleor), which is the worst case: the pages
 * customers actually open are mostly served from the cache and do not read at all.
 */
/** `optional`: the page renders without it (the market switcher and the hreflang of a product page). */
type Read = { op: string; deadlineMs?: number; optional?: boolean };
type Page = { name: string; reads: Read[] };

const PRODUCT: Page = {
	name: "product (cold)",
	reads: [
		{ op: "ProductDetails", deadlineMs: 8_000 },
		{ op: "ProductMarketPresence", deadlineMs: 1_500, optional: true },
	],
};
const HOME: Page = {
	name: "home",
	reads: [{ op: "HomepageShelf" }, { op: "HomeHeroProduct" }, { op: "HomeImagery" }],
};
const CATEGORY: Page = {
	name: "category",
	reads: [{ op: "CategoryOverview" }, { op: "ProductListByCategory" }, { op: "CategoryFacets" }],
};
const VEHICLE: Page = {
	name: "vehicle page",
	reads: [{ op: "VehicleSetShelves" }, { op: "CategoryNavigation" }],
};
/** A robot page that also reads one shelf that is not in the cache. */
const ROBOT_WITH_SHELF: Page = { name: "robot page", reads: [...PRODUCT.reads, { op: "CategoryOverview" }] };
const CUSTOMER_PAGES = [HOME, CATEGORY, VEHICLE, PRODUCT];

/** `AbortSignal.timeout` runs on the real clock, which virtual time does not move. */
function virtualTimeout(ms: number): AbortSignal {
	const controller = new AbortController();
	setTimeout(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")), ms);
	return controller.signal;
}

const SERVICE_MS = 500;
const TICK_MS = 50;

async function flood(
	env: Record<string, string>,
	opts: { seconds: number; robotPerSecond: number; shelfEvery?: number },
) {
	vi.resetModules();
	delete process.env.SALEOR_MAX_WAITING_REQUESTS;
	delete process.env.SALEOR_MAX_QUEUE_WAIT_MS;
	for (const [k, v] of Object.entries(env)) process.env[k] = v;
	process.env.NEXT_PUBLIC_SALEOR_API_URL = "https://api.example.test/graphql/";
	const { executePublicGraphQL } = await import(/* @vite-ignore */ process.env.FLOOD_MODULE ?? "./graphql");
	const { TypedDocumentString } = await import("@/gql/graphql");

	globalThis.fetch = vi.fn(
		(_url: string, init?: RequestInit) =>
			new Promise<Response>((resolve, reject) => {
				const done = setTimeout(
					() =>
						resolve(
							new Response(JSON.stringify({ data: { ok: true } }), {
								status: 200,
								headers: { "content-type": "application/json" },
							}),
						),
					SERVICE_MS,
				);
				init?.signal?.addEventListener(
					"abort",
					() => {
						clearTimeout(done);
						reject(new DOMException("Aborted", "AbortError"));
					},
					{ once: true },
				);
			}),
	) as unknown as typeof fetch;

	const run = async (page: Page): Promise<{ ok: boolean; ms: number }> => {
		const started = Date.now();
		const results = await Promise.all(
			page.reads.map((read) =>
				executePublicGraphQL(
					new TypedDocumentString(`query ${read.op} { x }`, {}) as never,
					{
						cache: "no-store",
						retry: false,
						...(read.deadlineMs ? { signal: virtualTimeout(read.deadlineMs) } : {}),
					} as never,
				),
			),
		);
		return {
			ok: results.every((r, i) => r.ok || page.reads[i]!.optional),
			ms: Date.now() - started,
		};
	};

	const customers: Array<{ page: Page; done: Promise<{ ok: boolean; ms: number }> }> = [];
	let robotOk = 0;
	let robotAll = 0;
	let robotDebt = 0;
	let customerDebt = 0;
	let next = 0;
	const ticks = (opts.seconds * 1000) / TICK_MS;
	for (let i = 0; i < ticks; i += 1) {
		robotDebt += (opts.robotPerSecond * TICK_MS) / 1000;
		while (robotDebt >= 1) {
			robotDebt -= 1;
			robotAll += 1;
			void run(opts.shelfEvery && robotAll % opts.shelfEvery === 0 ? ROBOT_WITH_SHELF : PRODUCT).then((r) => {
				if (r.ok) robotOk += 1;
			});
		}
		customerDebt += (2 * TICK_MS) / 1000; // two customer pages a second
		while (customerDebt >= 1) {
			customerDebt -= 1;
			const page = CUSTOMER_PAGES[next++ % CUSTOMER_PAGES.length]!;
			customers.push({ page, done: run(page) });
		}
		await vi.advanceTimersByTimeAsync(TICK_MS);
	}
	// Let everything that is still waiting come to its end (the slowest customer waited tens of seconds).
	await vi.advanceTimersByTimeAsync(120_000);
	const settled = await Promise.all(customers.map(async (c) => ({ page: c.page.name, ...(await c.done) })));

	const byPage = new Map<string, { n: number; ok: number; ms: number[] }>();
	for (const s of settled) {
		const e = byPage.get(s.page) ?? { n: 0, ok: 0, ms: [] };
		e.n += 1;
		if (s.ok) e.ok += 1;
		e.ms.push(s.ms);
		byPage.set(s.page, e);
	}
	const pct = (xs: number[], p: number) =>
		[...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] ?? 0;
	return {
		robot: { all: robotAll, ok: robotOk },
		pages: Object.fromEntries(
			[...byPage].map(([name, e]) => [
				name,
				{ n: e.n, ok: e.ok, p50: pct(e.ms, 0.5), p95: pct(e.ms, 0.95), max: Math.max(...e.ms) },
			]),
		),
	};
}

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

const UNBOUNDED = { SALEOR_MAX_WAITING_REQUESTS: "0", SALEOR_MAX_QUEUE_WAIT_MS: "0" };

/**
 * The numbers of the report: `FLOOD …` lines, one per case. `pnpm vitest run src/lib/graphql-queue-flood.test.ts`
 * prints them; with `FLOOD_MODULE=./graphql-before` they are those of any other copy of the client.
 */
describe("a customer during a flood", () => {
	const share = (r: Awaited<ReturnType<typeof flood>>, names: string[]) => {
		const rows = names.map((n) => r.pages[n]!);
		return rows.reduce((a, x) => a + x.ok, 0) / rows.reduce((a, x) => a + x.n, 0);
	};
	const SHELVES = ["home", "category", "vehicle page"];

	it("keeps the shelves of the shop whole while a robot walks cold product pages", async () => {
		const r = await flood({}, { seconds: 60, robotPerSecond: 70 });
		console.log(`FLOOD products only ${JSON.stringify(r)}`);
		expect(share(r, SHELVES)).toBeGreaterThanOrEqual(0.95);
		for (const name of SHELVES) expect(r.pages[name]!.p95).toBeLessThanOrEqual(3_000);
	}, 120_000);

	it("keeps the shelves whole when one robot page in twenty also reads an uncached shelf", async () => {
		const r = await flood({}, { seconds: 60, robotPerSecond: 70, shelfEvery: 20 });
		console.log(`FLOOD one in twenty ${JSON.stringify(r)}`);
		expect(share(r, SHELVES)).toBeGreaterThanOrEqual(0.9);
	}, 120_000);

	it("reports the unbounded line and the case in which robots fill the page line too", async () => {
		const before = await flood(UNBOUNDED, { seconds: 60, robotPerSecond: 70 });
		console.log(`FLOOD products only, no bounds ${JSON.stringify(before)}`);
		const worst = await flood({}, { seconds: 60, robotPerSecond: 70, shelfEvery: 5 });
		console.log(`FLOOD one in five ${JSON.stringify(worst)}`);
		expect(worst.robot.all).toBeGreaterThan(4000);
	}, 120_000);
});
