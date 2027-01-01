import { afterEach, describe, expect, it, vi } from "vitest";

import {
	formatTrafficLine,
	recordSaleorQueueDepth,
	forgetSaleorQueueShed,
	recordSaleorQueueShed,
	saleorQueueShedding,
	recordSaleorQueueWait,
	recordSaleorWire,
	startSaleorTrafficLog,
	takeSaleorQueueWaits,
	takeSaleorTraffic,
} from "./saleor-traffic";

afterEach(() => {
	takeSaleorTraffic();
	takeSaleorQueueWaits();
	vi.useRealTimers();
});

describe("saleor traffic", () => {
	it("counts the requests by operation with their time, and the failed and the slow ones", () => {
		recordSaleorWire("ProductDetails", 40, true);
		recordSaleorWire("ProductDetails", 60, true);
		recordSaleorWire("CategoryPrices", 2_500, false);

		const line = formatTrafficLine(takeSaleorTraffic(), new Date("2026-11-15T19:20:00Z"), 60);

		expect(line).toBe(
			"[saleor-traffic] t=2026-11-15T19:20:00.000Z window=60s total=3 failed=1 slow=1" +
				" | ProductDetails=2(avg 50ms) CategoryPrices=1(avg 2500ms, 1 slow, 1 failed)",
		);
	});

	it("says nothing for a minute without requests, and starts from zero after a line", () => {
		expect(formatTrafficLine(takeSaleorTraffic(), new Date(), 60)).toBeNull();
		recordSaleorWire("A", 1, true);
		takeSaleorTraffic();
		expect(formatTrafficLine(takeSaleorTraffic(), new Date(), 60)).toBeNull();
	});

	it("lists the busiest operations and sums the rest", () => {
		for (let i = 0; i < 14; i += 1) {
			for (let n = 0; n <= i; n += 1) recordSaleorWire(`Op${i}`, 10, true);
		}
		const line = formatTrafficLine(takeSaleorTraffic(), new Date(), 60)!;
		expect(line).toContain("Op13=14(");
		expect(line).not.toContain("Op0=");
		expect(line).toMatch(/\| other=3$/);
	});

	it("adds what the queues did when a request had to wait, and nothing when none did", () => {
		recordSaleorWire("ProductDetails", 40, true);
		const quiet = formatTrafficLine(
			takeSaleorTraffic(),
			new Date("2026-12-14T07:00:00Z"),
			60,
			takeSaleorQueueWaits(),
		);
		expect(quiet).toBe(
			"[saleor-traffic] t=2026-12-14T07:00:00.000Z window=60s total=1 failed=0 slow=0 | ProductDetails=1(avg 40ms)",
		);

		recordSaleorWire("ProductDetails", 40, true);
		recordSaleorQueueDepth(3);
		recordSaleorQueueDepth(7);
		recordSaleorQueueDepth(2);
		recordSaleorQueueWait(100, true);
		recordSaleorQueueWait(300, true);
		recordSaleorQueueWait(1_500, false);
		const busy = formatTrafficLine(
			takeSaleorTraffic(),
			new Date("2026-12-14T07:01:00Z"),
			60,
			takeSaleorQueueWaits(),
		);
		expect(busy).toBe(
			"[saleor-traffic] t=2026-12-14T07:01:00.000Z window=60s total=1 failed=0 slow=0 | ProductDetails=1(avg 40ms)" +
				" | queue waited=2(avg 200ms) gave_up=1 max_wait=1500ms peak_waiting=7",
		);
		// Taken means emptied: the next minute starts from zero.
		expect(takeSaleorQueueWaits()).toEqual({
			waited: 0,
			waitMs: 0,
			maxWaitMs: 0,
			gaveUp: 0,
			peakWaiting: 0,
			shed: 0,
		});
	});

	it("prints the minute in which every request gave up in the queue and none was sent", () => {
		recordSaleorQueueDepth(4);
		recordSaleorQueueWait(1_500, false);
		const line = formatTrafficLine(
			takeSaleorTraffic(),
			new Date("2026-12-14T07:02:00Z"),
			60,
			takeSaleorQueueWaits(),
		);
		expect(line).toBe(
			"[saleor-traffic] t=2026-12-14T07:02:00.000Z window=60s total=0 failed=0 slow=0" +
				" | queue waited=0 gave_up=1 max_wait=1500ms peak_waiting=4",
		);
	});

	it("says how many requests were refused, and prints a minute in which that was all that happened", () => {
		recordSaleorQueueShed();
		recordSaleorQueueShed();
		const line = formatTrafficLine(
			takeSaleorTraffic(),
			new Date("2026-12-25T11:00:00Z"),
			60,
			takeSaleorQueueWaits(),
		);
		expect(line).toBe(
			"[saleor-traffic] t=2026-12-25T11:00:00.000Z window=60s total=0 failed=0 slow=0" +
				" | queue waited=0 gave_up=0 max_wait=0ms peak_waiting=0 shed=2",
		);
	});

	it("prints a line each interval while there is traffic, from one timer however often it is started", () => {
		vi.useFakeTimers();
		const lines: string[] = [];
		const stop = startSaleorTrafficLog(60, (line) => lines.push(line));
		expect(startSaleorTrafficLog(60, (line) => lines.push(line))).toBe(stop);

		recordSaleorWire("ProductDetails", 30, true);
		vi.advanceTimersByTime(60_000);
		vi.advanceTimersByTime(60_000);

		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain("total=1");
		stop();
	});
});

describe("saleorQueueShedding", () => {
	it("is true for a few seconds after a read was refused, and only then", () => {
		forgetSaleorQueueShed();
		expect(saleorQueueShedding()).toBe(false);
		recordSaleorQueueShed();
		expect(saleorQueueShedding()).toBe(true);
		expect(saleorQueueShedding(15_000, performance.timeOrigin + performance.now() + 14_000)).toBe(true);
		expect(saleorQueueShedding(15_000, performance.timeOrigin + performance.now() + 16_000)).toBe(false);
		forgetSaleorQueueShed();
	});
});
