import assert from "node:assert/strict";
import test from "node:test";
import { vitals } from "./storefront-vitals.mjs";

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
