/**
 * Runs once when the server process starts.
 *
 * Its job is to make the settings that fail SILENTLY visible. Each one below is
 * decided by the environment, changes nothing observable from the outside when it is
 * wrong, and is only noticed once the damage is done — so each prints its resolved
 * state at boot, in a single line the deploy script reads back to check that what is
 * running is what was asked for.
 *
 * `MAKY_LIVE_MARKETS` decides which markets Google may index; a misreading shows up
 * as a market missing from search results, or in them too early. The withdrawal line
 * covers the § 20a online function, where the quiet failure is a page that answers 200
 * without its form.
 *
 * Names, verdicts and counts only. No line here prints a value it read, and the
 * helpers it calls are written to return names rather than settings for that reason.
 *
 * An unknown token is reported as an error rather than a warning, but it does not
 * abort the boot: `liveMarkets()` already degrades safely (unknown names dropped, an
 * empty result falling back to the default), and a typo in an env var should not be
 * able to take the site down. Making it visible is the deploy script's job, and it
 * treats this line as a post-deploy check — exit 75, not a rollback.
 */
export async function register(): Promise<void> {
	// Guard the runtime: `register` also runs in the edge runtime, where this is
	// neither useful nor guaranteed to see the same env.
	if (process.env.NEXT_RUNTIME !== "nodejs") return;

	// First, while no request exists yet: the context that background work runs in. Captured
	// any later, it could be a render's — see `src/lib/async/detached.ts`. Not during `next
	// build`, whose prerenders must keep counting a dataset load as their own work so that
	// they wait for it.
	const building = process.env.NEXT_PHASE === "phase-production-build";
	if (!building) {
		const { captureRootContext } = await import("./lib/async/detached");
		captureRootContext();
	}

	const { describeMarketState } = await import("./lib/market-state");
	const { live, preview, unknown, indexable, liveNotIndexable } = describeMarketState();

	console.log(
		`[market-state] live=${live.join(",")} preview=${preview.join(",")} unknown=${unknown.join(",")}` +
			` indexable=${indexable.join(",")}`,
	);

	// The 404 gate decides HTTP statuses from an upstream lookup, so which markets
	// and families it is armed for has to be visible at a glance rather than
	// reconstructed from three env vars during an incident.
	const { describeGate } = await import("./lib/route-existence");
	const gate = describeGate();
	console.log(
		`[route-existence] gate=${gate.enabled ? "on" : "off"} markets=${gate.markets.join(",")} ` +
			`families=${gate.families.join(",")}`,
	);

	// Same read-back for the § 20a online function. It has two independent
	// preconditions and each one fails quietly on its own: the interlock decides
	// whether the form is OFFERED, the four transport settings decide whether a
	// submitted notice can be STORED. With either one missing the page stays up
	// without the form, at HTTP 200, and nobody would notice that from the outside
	// on the one page where a customer is exercising a statutory right.
	//
	// Names only, never values. `missingFormsSettings()` exists precisely so that
	// nothing here is ever tempted to print the Cloudflare Access pair or the HMAC
	// secret, and `transport=` reports readiness rather than what it read.
	const { withdrawalAttemptsDir, withdrawalCasesOn, withdrawalExperience } = await import(
		"./lib/withdrawal/contract"
	);
	const { attemptStoreReady } = await import("./lib/withdrawal/notice/attempt-store");
	const { onlineFunctionProblem } = await import("./lib/withdrawal/servable");
	const { missingFormsSettings } = await import("./lib/forms/env");

	// The notice of `returns-v3` is kept on the disk before it is sent, so this comes first: it makes
	// the directory. The directory outlives the switch, because attempts confirmed before it was turned
	// back still end here.
	const experience = withdrawalExperience();
	const attemptsReady = await attemptStoreReady();
	// Not during a build, which reads the same settings and must not send anybody's notice. And started
	// even when the directory cannot be used now: it may come back, and until then the reports say so.
	if (!building && withdrawalAttemptsDir()) {
		const { startAttemptRecovery } = await import("./lib/withdrawal/notice/recovery");
		startAttemptRecovery();
	}

	const problem = onlineFunctionProblem();
	const missing = missingFormsSettings();
	console.log(
		`[withdrawal] form=${problem === null ? "on" : "off"} ` +
			`transport=${missing.length === 0 ? "configured" : "incomplete"} ` +
			`missing=${missing.join(",")}`,
	);
	console.log(
		`[withdrawal] experience=${experience ?? "unknown"} attempts=${attemptsReady ? "ready" : "unusable"} ` +
			`cases=${withdrawalCasesOn() ? "on" : "off"}`,
	);
	if (problem !== null) console.warn(`[withdrawal] online-function-off — ${problem}`);

	// How hard we are willing to lean on Saleor. Its quiet failure is the one that hid the
	// longest: a 200 ms floor under every query cost a flat ~170 ms of idle wait on every
	// page and capped the whole site at 15 queries per second, and nothing anywhere said so —
	// the site was simply slow. Settings, not secrets, so the numbers themselves are printed.
	const { saleorQueueSettings } = await import("./lib/graphql");
	const queue = saleorQueueSettings();
	console.log(
		`[saleor-queue] max_concurrent=${queue.maxConcurrent} min_delay_ms=${queue.minDelayMs} ` +
			`max_waiting=${queue.maxWaiting} max_wait_ms=${queue.maxWaitMs}`,
	);
	if (queue.minDelayMs > 0) {
		console.warn(
			`[saleor-queue] every Saleor query is held for at least ${queue.minDelayMs} ms whatever ` +
				`Saleor does, and the site is capped at ${Math.round(
					(queue.maxConcurrent * 1000) / queue.minDelayMs,
				)} ` +
				`queries/second. Unset SALEOR_MIN_REQUEST_DELAY_MS unless an upstream rate limit needs it.`,
		);
	}

	if (unknown.length > 0) {
		console.error(
			`[market-state] MAKY_LIVE_MARKETS contains ${unknown.length} name(s) that are not markets: ` +
				`${unknown.join(", ")}. They were ignored. Fix the env var — the live set in use is ` +
				`${live.join(",")}.`,
		);
	}

	// Live but still baked `noindex`. Not an error — it is the intended state between a
	// market opening for business and being handed to a crawler — but it must be visible,
	// because the symptom otherwise is a market that sells, appears in no sitemap and
	// quietly refuses every crawler, with nothing in the logs to say why.
	if (liveNotIndexable.length > 0) {
		console.warn(
			`[market-state] live but NOT indexable: ${liveNotIndexable.join(",")}. These markets ` +
				`sell and route normally and are deliberately invisible to search — their pages carry ` +
				`a baked noindex and they are absent from the sitemap and every hreflang cluster. ` +
				`Add them to MAKY_INDEXABLE_MARKETS and DEPLOY (not just restart) to lift it.`,
		);
	}

	// What this process is made of, once a minute, in the same out log as the lines above — the one
	// line here that is a sample and not a read-back. `atop` can say how big `next-server` is and
	// never what it is made of; `[memory]` against its `rss` says whether a plateau is held garbage,
	// live data or native memory (src/lib/memory-log.ts). Not during `next build`, whose memory is
	// not the server's; not outside a production server, where it would only add noise to a dev
	// session or a test; off with MAKY_MEMORY_LOG_SECONDS=0.
	if (!building && process.env.NODE_ENV === "production") {
		const { memoryLogSeconds, startMemoryLog } = await import("./lib/memory-log");
		const seconds = memoryLogSeconds(process.env.MAKY_MEMORY_LOG_SECONDS);
		if (seconds > 0) startMemoryLog(seconds);

		// What this process asks Saleor, by operation, once a minute (src/lib/saleor-traffic.ts). Off with
		// MAKY_SALEOR_TRAFFIC_LOG_SECONDS=0; an unreadable value is the default, not a flood.
		// What /api/revalidate has counted but not yet written when the process is told to stop
		// (src/lib/revalidate-shutdown.ts).
		const { installRevalidateShutdown } = await import("./lib/revalidate-shutdown");
		installRevalidateShutdown();

		const trafficRaw = Number(process.env.MAKY_SALEOR_TRAFFIC_LOG_SECONDS ?? "60");
		const trafficSeconds = Number.isInteger(trafficRaw) && trafficRaw >= 0 ? trafficRaw : 60;
		if (trafficSeconds > 0) {
			const { startSaleorTrafficLog } = await import("./lib/saleor-traffic");
			startSaleorTrafficLog(Math.max(10, Math.min(3600, trafficSeconds)));
		}
	}

	// The category slugs the proxy tells a category from a product with: the build's floor plus
	// whatever Saleor holds beyond it, loaded before the first request — for a moment at most, so a
	// Saleor that is slow cannot hold the start — instead of by it. Its `[live-categories]
	// floor=… live=…` line is the boot-time answer to "which categories will this process route at
	// the root". Not during `next build`, where nothing here reaches out (the prerenders fetch for
	// themselves) and the output is the floor's: a category outside it that the nav links to is
	// baked into the prerender as `/categories/…` — which 308s to its root — until that cache
	// entry is rebuilt, which the navigation profile does hourly.
	if (!building) {
		const { prewarmLiveCategories } = await import("./lib/live-categories");
		await prewarmLiveCategories();
	}

	// Heavy warm-ups go ONE AFTER THE OTHER. The first live market starts its search index as soon as its
	// category reads finish. The other markets follow, with maker counts still ahead of the sitemap.
	// Together with the deploy's own checks they used to open every market's reads at the same moment.
	// Three restarts within nine minutes (2026-11-04) left Saleor's database running dozens of COUNTs
	// at once. None of these tasks may hold the start, and a request can build any missing answer.
	//
	// The makers each market sells, asked one market at a time before the first visitors do. Without it
	// every market asked for its brand counts at once on its first page, and the reads that ran out of
	// time were the 500s on `/znacky` right after a restart (2026-11-03). The lists are kept in the
	// process; a later fault shows the last answer instead of nothing. Off with MAKY_BRANDS_PREWARM=0.
	//
	// The roof-rack category's price bands and row of sub-categories, and the Slovak bike listing's
	// price and maker filters, before the first visit. Off with MAKY_CATEGORIES_PREWARM=0.
	//
	// The products of the homepage, six short queries per market. The first market's go first of all: its
	// homepage is where most visits start. Then they are kept from running out for as long as the process lives
	// (src/lib/homepage/shelf-store.ts). Both off with MAKY_HOME_PREWARM=0.
	//
	// The search's own index of each market's shelf (`lib/search/shelf-source.ts`): under a thousand
	// products per market, read one market after another, about a minute in all. Without it the first
	// search of a market after a restart is answered by Saleor's search alone. Off with MAKY_SEARCH_PREWARM=0.
	//
	// The sitemap's product lists, built in the background so the first crawler (or the deploy's own
	// check) finds them kept instead of walking Saleor for 14 to 18 seconds per market. It is what a
	// request would have done anyway, only earlier. Only a production server: a dev session or a test
	// has no use for it, and `next build` does not reach Saleor from here. Off with MAKY_SITEMAP_PREWARM=0.
	if (!building && process.env.NODE_ENV === "production") {
		const home = process.env.MAKY_HOME_PREWARM !== "0";
		if (home) (await import("./lib/homepage/featured")).keepFeaturedShelves();
		const { startBootWarmups } = await import("./lib/boot-warmups");
		startBootWarmups({
			home,
			categories: process.env.MAKY_CATEGORIES_PREWARM !== "0",
			brands: process.env.MAKY_BRANDS_PREWARM !== "0",
			search: process.env.MAKY_SEARCH_PREWARM !== "0",
			sitemap: process.env.MAKY_SITEMAP_PREWARM !== "0",
		});
	}

	// The fitment dataset, loaded before the first request instead of by it: after this, no
	// render waits for the 8 MB download. Its `[fitment] loaded <version> <datasetHash>` line
	// is the boot-time answer to "which dataset is this process serving". Bounded by
	// MAKY_FITMENT_TIMEOUT_MS; a CFM outage at boot is held and retried in the background,
	// never thrown.
	if (!building) {
		const { prewarmFitmentDataset } = await import("./lib/fitment/provider");
		await prewarmFitmentDataset();
	}

	// Then the release manifest. Started last and never awaited: its first pass downloads and verifies up to
	// ten content files and the dataset, which is minutes of work on a cold CFM, and no request may wait
	// for it. Until a market has a verified file it keeps being answered by the settings above, so turning
	// this on changes nothing a visitor sees. Its read-back line says which settings are in charge. Not
	// during `next build`: nothing there may open a timer or a connection.
	if (!building) {
		const { startReleaseSync } = await import("./lib/catalog-release/sync");
		startReleaseSync();
	}

	// What has changed in the ratings and questions of the CMS, asked once a minute, because an event of the CMS can
	// get lost (src/lib/reviews/watch.ts). Asks nobody while no market has them switched on.
	if (!building) {
		const { startReviewsWatch } = await import("./lib/reviews/watch-timer");
		startReviewsWatch();
	}
}
