import assert from "node:assert/strict";
import test from "node:test";
import { compareVitals, parseArguments, vitals } from "./storefront-vitals.mjs";

const options = { account: "account", token: "fake-test-token", end: new Date("2026-12-19T00:00:00Z") };
const reply = (groups) =>
	Response.json({
		data: { viewer: { accounts: [{ rumWebVitalsEventsAdaptiveGroups: groups }] } },
	});

test("asks only for per-device aggregates, over a single 24-hour window for the selected page", async () => {
	const report = await vitals({
		...options,
		scope: "bikes",
		request: async (url, init) => {
			assert.equal(url, "https://api.cloudflare.com/client/v4/graphql");
			assert.equal(init.redirect, "error");
			const { query, variables } = JSON.parse(init.body);
			assert.doesNotMatch(query, /requestPath|referrer|userAgent/i);
			assert.deepEqual(variables.filter, {
				requestHost: "maky.store",
				requestPath: "/sk/nosice-bicyklov",
				datetime_geq: "2026-12-18T00:00:00.000Z",
				datetime_lt: "2026-12-19T00:00:00.000Z",
			});
			return reply([
				{
					dimensions: { deviceType: "mobile" },
					sum: { lcpTotal: 15, inpTotal: 0, clsTotal: 12 },
					quantiles: {
						largestContentfulPaintP75: 1796000,
						interactionToNextPaintP75: 0,
						cumulativeLayoutShiftP75: 0.02,
					},
				},
				{
					dimensions: { deviceType: "desktop" },
					sum: { lcpTotal: 6, inpTotal: 4, clsTotal: 6 },
					quantiles: {
						largestContentfulPaintP75: -1,
						interactionToNextPaintP75: 125000,
						cumulativeLayoutShiftP75: 0,
					},
				},
			]);
		},
	});
	assert.deepEqual(
		report.devices.map((d) => [d.device, d.lcpP75Ms, d.inpP75Ms, d.clsP75]),
		[
			["mobile", 1796, null, 0.02],
			["desktop", null, 125, 0],
		],
	);
	assert.doesNotMatch(JSON.stringify(report), /fake-test-token/);
});

test("rejects missing credentials, arbitrary paths and partial GraphQL data", async () => {
	await assert.rejects(vitals({ ...options, token: "" }), /CLOUDFLARE/);
	await assert.rejects(vitals({ ...options, scope: "/private" }), /Choose/);
	await assert.rejects(
		vitals({ ...options, request: async () => Response.json({ errors: [{}], data: {} }) }),
		/complete report/,
	);
	const empty = await vitals({ ...options, request: async () => reply([]) });
	assert.equal(empty.devices.length, 0);
	assert.ok(!("requestPath" in empty.filter));
});

const periods = {
	...options,
	beforeEnd: new Date("2025-01-02T18:00:00+01:00"),
	afterEnd: new Date("2025-01-09T18:00:00+01:00"),
};
const group = (deviceType, lcp, count = 30) => ({
	dimensions: { deviceType },
	sum: { lcpTotal: count, inpTotal: 7, clsTotal: 30 },
	quantiles: {
		largestContentfulPaintP75: lcp,
		interactionToNextPaintP75: 130000,
		cumulativeLayoutShiftP75: 0,
	},
});

test("pairs devices by name over matching page windows and guards each p75 separately", async () => {
	const filters = [];
	const results = [
		[group("mobile", 1800000), group("desktop", 2000000, 29)],
		[group("desktop", 1800000), group("mobile", 1650000)],
	];
	const report = await compareVitals({
		...periods,
		scope: "home",
		request: async (_, init) => {
			filters.push(JSON.parse(init.body).variables.filter);
			return reply(results.shift());
		},
	});
	assert.deepEqual(filters, [report.before, report.after]);
	assert.deepEqual(
		filters.map((f) => [f.requestPath, f.datetime_geq, f.datetime_lt]),
		[
			["/sk", "2025-01-01T17:00:00.000Z", "2025-01-02T17:00:00.000Z"],
			["/sk", "2025-01-08T17:00:00.000Z", "2025-01-09T17:00:00.000Z"],
		],
	);
	const [mobile, desktop] = report.devices;
	assert.equal(report.comparedMetrics, 3);
	assert.deepEqual(mobile.lcpP75Ms, {
		before: 1800,
		after: 1650,
		beforeSamples: 30,
		afterSamples: 30,
		status: "compared",
		delta: -150,
	});
	assert.equal(mobile.clsP75.delta, 0);
	assert.equal(mobile.inpP75Ms.status, "insufficient");
	assert.equal(desktop.lcpP75Ms.status, "insufficient");
	assert.equal(desktop.lcpP75Ms.delta, null);
	assert.doesNotMatch(JSON.stringify(report), /fake-test-token|Bearer|account/);
});

test("never treats an absent device, a missing metric or no data as a speedup", async () => {
	for (const results of [
		[[], []],
		[[group("mobile", 1230000)], [group("desktop", 0)]],
		[[group("mobile", 1230000, 100)], [group("mobile", -1, 100)]],
	]) {
		const report = await compareVitals({
			...periods,
			minSamples: 100,
			request: async () => reply(results.shift()),
		});
		assert.equal(report.comparedMetrics, 0);
		for (const device of report.devices) {
			assert.equal(device.lcpP75Ms.status, "missing");
			assert.equal(device.lcpP75Ms.delta, null);
		}
	}
});

test("rejects invalid or incomplete comparisons before fetching", async () => {
	const request = async () => assert.fail("Invalid comparisons must not query Cloudflare");
	for (const invalid of [
		{ beforeEnd: new Date("invalid") },
		{ afterEnd: new Date(periods.beforeEnd.getTime() + 86399999) },
		{ afterEnd: new Date(Date.now() + 86400000) },
		{ minSamples: 0 },
		{ minSamples: 3.5 },
	]) {
		await assert.rejects(compareVitals({ ...periods, ...invalid, request }), /time|period|sample/);
	}
});

test("rejects repeated or malformed device groups instead of selecting an arbitrary p75", async () => {
	const row = group("desktop", 1200000);
	for (const groups of [[row, row], [null], [{ ...row, dimensions: {} }]]) {
		await assert.rejects(vitals({ ...options, request: async () => reply(groups) }), /complete report/);
	}
});

test("CLI preserves a single window and requires explicit, valid comparison dates", () => {
	assert.deepEqual(parseArguments(["home", "2026-12-19"]), { scope: "home", end: options.end });
	assert.deepEqual(
		parseArguments(["home", "--compare", "2025-01-02T18:00+01:00", "2025-01-09T17:00Z", "70"]),
		{
			scope: "home",
			beforeEnd: periods.beforeEnd,
			afterEnd: periods.afterEnd,
			minSamples: 70,
		},
	);
	for (const before of ["2025-01-01T00:00", "2025-02-30T00:00Z"]) {
		assert.throws(
			() => parseArguments(["home", "--compare", before, "2025-03-10T00:00Z"]),
			/time zone|calendar/,
		);
	}
});
