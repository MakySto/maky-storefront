// Read existing Cloudflare Web Analytics aggregates, never individual URLs or visitor records.
// node scripts/checks/storefront-vitals.mjs [shop|home|bikes|epos] [ISO-8601 end of the 24h window]
// Use a read-only account analytics token, never the public beacon token.
const DAY = 86_400_000;
// A reporting floor, not a significance test. INP often has far fewer samples than LCP.
const DEFAULT_MIN_SAMPLES = 30;
const help = `node scripts/checks/storefront-vitals.mjs [shop|home|bikes|epos] [end]
node scripts/checks/storefront-vitals.mjs [shop|home|bikes|epos] --compare <beforeEnd> <afterEnd> [minSamples]

Use ISO timestamps with a time zone, e.g. 2026-12-10T00:00:00Z. Each ends a 24h interval.
Pick matching weekdays outside the release.
Each metric needs ${DEFAULT_MIN_SAMPLES} samples per device per interval by default.
Negative deltas mean lower p75. Exit 2 means no usable results.
Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_ANALYTICS_TOKEN for read-only access.`;

const pages = {
	shop: null,
	home: "/sk",
	bikes: "/sk/nosice-bicyklov",
	epos: "/sk/nosic-bicyklov-thule-epos-2-978-th978100",
};

const query = `query StorefrontVitals($account: String!, $filter: AccountRumWebVitalsEventsAdaptiveGroupsFilter_InputObject!) {
	viewer {
		accounts(filter: { accountTag: $account }) {
			rumWebVitalsEventsAdaptiveGroups(limit: 20, filter: $filter) {
				dimensions { deviceType }
				sum { lcpTotal inpTotal clsTotal }
				quantiles { largestContentfulPaintP75 interactionToNextPaintP75 cumulativeLayoutShiftP75 }
			}
		}
	}
}`;

function metric(value, samples, divisor = 1) {
	// Missing events are common for INP. Cloudflare returns negative values for N/A.
	return Number.isFinite(samples) && samples > 0 && Number.isFinite(value) && value >= 0
		? value / divisor
		: null;
}

export async function vitals({ scope = "shop", end = new Date(), account, token, request = fetch }) {
	if (!Object.hasOwn(pages, scope)) throw new Error("Choose shop, home, bikes or epos.");
	if (!account || !token) throw new Error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_ANALYTICS_TOKEN.");
	if (!Number.isFinite(end.getTime())) throw new Error("Invalid end of measurement window.");
	const filter = {
		requestHost: "maky.store",
		...(pages[scope] && { requestPath: pages[scope] }),
		datetime_geq: new Date(end.getTime() - DAY).toISOString(),
		datetime_lt: end.toISOString(),
	};
	const response = await request("https://api.cloudflare.com/client/v4/graphql", {
		method: "POST",
		redirect: "error",
		headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
		body: JSON.stringify({ query, variables: { account, filter } }),
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok) throw new Error(`Cloudflare returned HTTP ${response.status}.`);
	const { data, errors } = await response.json();
	const groups = data?.viewer?.accounts?.[0]?.rumWebVitalsEventsAdaptiveGroups;
	if (
		errors?.length ||
		!Array.isArray(groups) ||
		groups.some((g) => !g?.dimensions?.deviceType || !g.sum) ||
		new Set(groups.map((g) => g.dimensions.deviceType)).size !== groups.length
	)
		throw new Error("Cloudflare did not return a complete report.");
	return {
		filter,
		devices: groups.map(({ dimensions, sum, quantiles }) => ({
			device: dimensions.deviceType,
			samples: sum,
			lcpP75Ms: metric(quantiles?.largestContentfulPaintP75, sum.lcpTotal, 1000),
			inpP75Ms: metric(quantiles?.interactionToNextPaintP75, sum.inpTotal, 1000),
			clsP75: metric(quantiles?.cumulativeLayoutShiftP75, sum.clsTotal),
		})),
	};
}

function compareMetric(before, after, key, total, minSamples) {
	const from = before?.[key] ?? null;
	const to = after?.[key] ?? null;
	const beforeSamples = before?.samples[total] ?? 0;
	const afterSamples = after?.samples[total] ?? 0;
	const missing = from === null || to === null;
	const enough = beforeSamples >= minSamples && afterSamples >= minSamples;
	return {
		before: from,
		after: to,
		beforeSamples,
		afterSamples,
		status: missing ? "missing" : enough ? "compared" : "insufficient",
		delta: missing || !enough ? null : Number((to - from).toFixed(6)),
	};
}

export async function compareVitals({ beforeEnd, afterEnd, minSamples = DEFAULT_MIN_SAMPLES, ...options }) {
	if (!Number.isSafeInteger(minSamples) || minSamples < 1)
		throw new Error("Minimum samples must be a positive integer.");
	if (![beforeEnd, afterEnd].every((d) => d instanceof Date && Number.isFinite(d.getTime())))
		throw new Error("Provide two valid end times.");
	if (afterEnd - beforeEnd < DAY || afterEnd.getTime() > Date.now())
		throw new Error("Choose two completed, non-overlapping 24h periods in chronological order.");

	const before = await vitals({ ...options, end: beforeEnd });
	const after = await vitals({ ...options, end: afterEnd });
	const devices = new Set([...before.devices, ...after.devices].map((row) => row.device));
	let comparedMetrics = 0;
	const rows = Array.from(devices, (device) => {
		const from = before.devices.find((row) => row.device === device);
		const to = after.devices.find((row) => row.device === device);
		const compare = (key, total) => {
			const metric = compareMetric(from, to, key, total, minSamples);
			if (metric.status === "compared") comparedMetrics++;
			return metric;
		};
		return {
			device,
			lcpP75Ms: compare("lcpP75Ms", "lcpTotal"),
			inpP75Ms: compare("inpP75Ms", "inpTotal"),
			clsP75: compare("clsP75", "clsTotal"),
		};
	});
	return { before: before.filter, after: after.filter, minSamples, comparedMetrics, devices: rows };
}

function parseEnd(value) {
	const date = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i.exec(value);
	if (!date) throw new Error("An ISO timestamp with an explicit time zone is required.");
	// Date silently turns e.g. February 30 into a day in March.
	const midnight = new Date(date[1]);
	if (!Number.isFinite(midnight.getTime()) || !midnight.toISOString().startsWith(date[1]))
		throw new Error("Invalid calendar date.");
	return new Date(value);
}

export function parseArguments(args) {
	const [scope, mode, before, after, floor, extra] = args;
	if (extra !== undefined || (mode !== "--compare" && before !== undefined))
		throw new Error("Unexpected arguments. Run with --help for usage.");
	if (mode !== "--compare") return { scope, end: mode ? new Date(mode) : undefined };
	return {
		scope,
		beforeEnd: parseEnd(before),
		afterEnd: parseEnd(after),
		minSamples: floor === undefined ? undefined : Number(floor),
	};
}

if (import.meta.main && process.argv.includes("--help")) {
	console.log(help);
} else if (import.meta.main) {
	try {
		const options = {
			account: process.env.CLOUDFLARE_ACCOUNT_ID,
			token: process.env.CLOUDFLARE_ANALYTICS_TOKEN,
			...parseArguments(process.argv.slice(2)),
		};
		const report = "beforeEnd" in options ? await compareVitals(options) : await vitals(options);
		console.log(JSON.stringify(report, null, 2));
		if (!report.devices.length || report.comparedMetrics === 0) {
			console.error(
				report.devices.length ? "No metric has enough paired samples." : "No measurements in this window.",
			);
			process.exitCode = 2;
		}
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
