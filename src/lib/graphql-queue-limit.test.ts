import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CheckoutFindDocument, LanguageCodeEnum } from "@/gql/graphql";

import { executePublicGraphQL, saleorQueueSettings } from "./graphql";
import { takeSaleorQueueWaits, takeSaleorTraffic } from "./saleor-traffic";

/**
 * The limit of the Saleor queue has to hold for requests that start together.
 *
 * It did not: the queue looked for a free slot, awaited, and only then counted the slot as taken. Every request
 * started in one tick saw the count before any of them had raised it, so a `Promise.all` over a hundred reads put
 * a hundred requests on the wire past a limit of six (external code review 2026-12-12, PERF-02; frontend audit
 * 2026-12-13, M-04). A client deadline does not cancel a query in Saleor, so what the limit is for, capping what
 * expensive queries can pile up there, was exactly what it did not do.
 *
 * Asserted against a fetch that counts how many requests are out at once, through the public executor: the
 * property is about what reaches the wire, not about a counter inside the queue.
 */
const SLOTS = saleorQueueSettings().maxConcurrent;

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const originalFetch = globalThis.fetch;

/** A Saleor that answers each request when the test says so, and knows how many it holds. */
function heldSaleor() {
	const held: Array<() => void> = [];
	const state = { out: 0, most: 0, sent: 0, order: [] as string[] };
	const fetchMock = vi.fn(
		(_url: string, init?: RequestInit) =>
			new Promise<Response>((resolve, reject) => {
				state.out += 1;
				state.sent += 1;
				state.most = Math.max(state.most, state.out);
				const { variables } = JSON.parse(String(init?.body)) as { variables: { id: string } };
				state.order.push(variables.id);
				// Answered or cut off by its deadline, whichever comes first: it is out once.
				let out = true;
				const leave = () => {
					if (out) state.out -= 1;
					out = false;
				};
				init?.signal?.addEventListener(
					"abort",
					() => {
						leave();
						reject(new DOMException("Aborted", "AbortError"));
					},
					{ once: true },
				);
				held.push(() => {
					leave();
					resolve(json({ data: { checkout: null } }));
				});
			}),
	);
	globalThis.fetch = fetchMock as unknown as typeof fetch;
	return {
		state,
		/** Answer the requests that are out now, oldest first. */
		answer(count = held.length) {
			for (const release of held.splice(0, count)) release();
		},
		/** Keep answering until nothing is out and nothing more arrives. */
		async drain() {
			for (let round = 0; round < 1_000 && (held.length > 0 || state.out > 0); round += 1) {
				this.answer();
				await settle();
			}
		},
	};
}

/** Let the queue hand slots on: its continuations are microtasks, a few turns deep. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const find = (id: string, signal?: AbortSignal, patient?: boolean) =>
	executePublicGraphQL(CheckoutFindDocument, {
		variables: { id, languageCode: LanguageCodeEnum.Sk },
		cache: "no-cache",
		retry: false,
		signal,
		patient,
	});

beforeEach(() => {
	process.env.NEXT_PUBLIC_SALEOR_API_URL = "https://api.example.test/graphql/";
	takeSaleorTraffic();
	takeSaleorQueueWaits();
});

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("the limit of the Saleor queue", () => {
	it("holds for a hundred requests started in one tick", async () => {
		const saleor = heldSaleor();

		const all = Promise.all(Array.from({ length: 100 }, (_, i) => find(`job-${i}`)));
		await settle();
		// Before the fix all hundred were out here.
		expect(saleor.state.out).toBe(SLOTS);

		await saleor.drain();
		const results = await all;

		expect(results.every((result) => result.ok)).toBe(true);
		expect(saleor.state.sent).toBe(100);
		expect(saleor.state.most).toBe(SLOTS);
		// What the traffic line will say about it: who waited, and how long the line of waiters got.
		expect(takeSaleorQueueWaits()).toMatchObject({
			waited: 100 - SLOTS,
			gaveUp: 0,
			peakWaiting: 100 - SLOTS,
		});
	});

	it("gives a finished request's slot to the one that has waited longest, not to a newcomer", async () => {
		const saleor = heldSaleor();
		const first = Array.from({ length: SLOTS }, (_, i) => find(`holder-${i}`));
		const waiting = find("waited");
		await settle();
		expect(saleor.state.order).not.toContain("waited");

		// One slot comes free, and a new request arrives in the same turn.
		saleor.answer(1);
		const newcomer = find("newcomer");
		await settle();

		expect(saleor.state.order.indexOf("waited")).toBeGreaterThan(-1);
		expect(saleor.state.order).not.toContain("newcomer");
		expect(saleor.state.most).toBe(SLOTS);

		await saleor.drain();
		await Promise.all([...first, waiting, newcomer]);
		expect(saleor.state.order.indexOf("waited")).toBeLessThan(saleor.state.order.indexOf("newcomer"));
	});

	it("loses no slot to a request that gave up waiting, and none to one that failed", async () => {
		const saleor = heldSaleor();
		const holders = Array.from({ length: SLOTS }, (_, i) => find(`holder-${i}`));
		const impatient = await find("impatient", AbortSignal.timeout(20));

		// Its deadline passed in the queue: nothing of it reached Saleor, and it says so.
		expect(impatient.ok).toBe(false);
		expect(!impatient.ok && impatient.error.queueStarved).toBe(true);
		expect(saleor.state.order).not.toContain("impatient");
		expect(takeSaleorQueueWaits()).toMatchObject({ waited: 0, gaveUp: 1, peakWaiting: 1 });

		// A holder whose own deadline passes on the wire gives its slot back too.
		const cut = find("cut-on-the-wire", AbortSignal.timeout(20));
		saleor.answer(1);
		expect((await cut).ok).toBe(false);

		await saleor.drain();
		await Promise.all(holders);

		// Every slot is back: the next batch gets all of them at once, and no more.
		const next = Promise.all(Array.from({ length: SLOTS + 3 }, (_, i) => find(`next-${i}`)));
		await settle();
		expect(saleor.state.out).toBe(SLOTS);
		await saleor.drain();
		expect((await next).every((result) => result.ok)).toBe(true);
		expect(saleor.state.most).toBe(SLOTS);
	});
});

/**
 * What a flood does to the line (2026-12-25). A robot sent 42 582 requests in ten minutes, each a cold page with
 * several reads, and the line for Saleor grew to 886 waiting at an average of 30 s while Saleor answered in 0.5 s:
 * pages came back 200 with grey blocks. A read that may be refused is refused at once when the line is full, and
 * gives up after a few seconds in it; the refusal is the failure a spent deadline already is (`queueStarved`), which
 * every page treats as "could not find out", never as an absence.
 */
describe("the bound of the Saleor queue", () => {
	// `CheckoutFind` is a `page` read: its line holds twice what the setting says (`QueueLane`).
	const MAX_WAITING = saleorQueueSettings().maxWaiting * 2;
	const MAX_WAIT_MS = saleorQueueSettings().maxWaitMs * 2;

	it("refuses a read at once when the line is full, and serves the ones already in it", async () => {
		const saleor = heldSaleor();
		const holders = Array.from({ length: SLOTS }, (_, i) => find(`holder-${i}`));
		const line = Array.from({ length: MAX_WAITING }, (_, i) => find(`line-${i}`));
		await settle();
		expect(saleor.state.out).toBe(SLOTS);

		const refused = await find("one-too-many");

		expect(refused.ok).toBe(false);
		expect(!refused.ok && refused.error).toMatchObject({
			type: "network",
			isRetryable: true,
			queueStarved: true,
		});
		expect(!refused.ok && refused.error.message).toContain("refused");
		expect(saleor.state.order).not.toContain("one-too-many");
		expect(takeSaleorQueueWaits()).toMatchObject({ shed: 1, peakWaiting: MAX_WAITING });

		// Nobody in the line was lost, and no slot with the one that was refused.
		await saleor.drain();
		const results = await Promise.all([...holders, ...line]);
		expect(results.every((result) => result.ok)).toBe(true);
		expect(saleor.state.most).toBe(SLOTS);
	});

	it("lets a read wait no longer than the budget for a slot, and never cuts one that has a slot", async () => {
		vi.useFakeTimers();
		try {
			const saleor = heldSaleor();
			const holders = Array.from({ length: SLOTS }, (_, i) => find(`holder-${i}`));
			const impatient = find("waited-too-long");
			await vi.advanceTimersByTimeAsync(MAX_WAIT_MS - 100);
			// Still in line: the budget is not over.
			expect(saleor.state.order).not.toContain("waited-too-long");
			await vi.advanceTimersByTimeAsync(200);

			const result = await impatient;
			expect(result.ok).toBe(false);
			expect(!result.ok && result.error.queueStarved).toBe(true);
			expect(saleor.state.order).not.toContain("waited-too-long");
			expect(takeSaleorQueueWaits()).toMatchObject({ shed: 1 });

			// The holders have been on the wire longer than the budget and still get their answer.
			saleor.answer();
			expect((await Promise.all(holders)).every((r) => r.ok)).toBe(true);
			// The timer of a read that was served does not fire later and take a slot with it.
			const served = find("served");
			await vi.advanceTimersByTimeAsync(0);
			saleor.answer();
			expect((await served).ok).toBe(true);
			await vi.advanceTimersByTimeAsync(MAX_WAIT_MS + 2_000);
			expect(takeSaleorQueueWaits().shed).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it("does not refuse a patient read, however long the line or the wait", async () => {
		vi.useFakeTimers();
		try {
			const saleor = heldSaleor();
			const holders = Array.from({ length: SLOTS }, (_, i) => find(`holder-${i}`));
			const patient = Array.from({ length: MAX_WAITING + 20 }, (_, i) => find(`walk-${i}`, undefined, true));
			// Past the budget, short of the 15 s the wire itself may take: the holders still hold their slots.
			await vi.advanceTimersByTimeAsync(MAX_WAIT_MS + 2_000);
			expect(saleor.state.order.filter((id) => id.startsWith("walk-"))).toHaveLength(0);
			expect(takeSaleorQueueWaits().shed).toBe(0);

			for (
				let round = 0;
				round < 1_000 && (saleor.state.out > 0 || saleor.state.sent < SLOTS + patient.length);
				round += 1
			) {
				saleor.answer();
				await vi.advanceTimersByTimeAsync(0);
			}
			const results = await Promise.all([...holders, ...patient]);
			expect(results.every((result) => result.ok)).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("what the traffic line counts as failed", () => {
	it("counts a 429 as a failure, like a 5xx, and a 200 and a 404 as answered", async () => {
		const statuses = [429, 503, 200, 404];
		globalThis.fetch = vi.fn(async () =>
			json({ data: { checkout: null } }, statuses.shift()),
		) as unknown as typeof fetch;

		for (let i = 0; i < 4; i += 1) await find(`status-${i}`);

		expect(takeSaleorTraffic().get("CheckoutFind")).toMatchObject({ count: 4, failed: 2 });
	});
});
