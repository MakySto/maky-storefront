// Read existing Cloudflare Web Analytics aggregates, never individual URLs or visitor records.
// node scripts/checks/storefront-vitals.mjs [shop|home|bikes|epos] [ISO-8601 end of the 24h window]
// Use a read-only account analytics token, never the public beacon token.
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
	return samples > 0 && Number.isFinite(value) && value >= 0 ? value / divisor : null;
}

export async function vitals({ scope = "shop", end = new Date(), account, token, request = fetch }) {
	if (!Object.hasOwn(pages, scope)) throw new Error("Choose shop, home, bikes or epos.");
	if (!account || !token) throw new Error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_ANALYTICS_TOKEN.");
	if (!Number.isFinite(end.getTime())) throw new Error("Invalid end of measurement window.");
	const filter = {
		requestHost: "maky.store",
		...(pages[scope] && { requestPath: pages[scope] }),
		datetime_geq: new Date(end.getTime() - 86_400_000).toISOString(),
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
	if (errors?.length || !Array.isArray(groups))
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

if (import.meta.main) {
	try {
		const report = await vitals({
			account: process.env.CLOUDFLARE_ACCOUNT_ID,
			token: process.env.CLOUDFLARE_ANALYTICS_TOKEN,
			scope: process.argv[2],
			end: process.argv[3] ? new Date(process.argv[3]) : undefined,
		});
		console.log(JSON.stringify(report, null, 2));
		if (!report.devices.length) {
			console.error("No measurements in this window.");
			process.exitCode = 2;
		}
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
