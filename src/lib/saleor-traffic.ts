/**
 * What this process asks Saleor, one line a minute, in the PM2 out log.
 *
 * It exists because of 2026-11-15: Saleor's own log showed 300 to 400 requests a minute from the storefront
 * and up to 1 329 in a burst, while the storefront's own nginx saw 80 to 115 requests a minute, 800 to 1 150
 * per ten minutes. Three to ten Saleor requests behind every page view, and no way to say WHICH, because
 * Saleor's nginx logs one path (`/graphql/`) and the storefront logged nothing about the requests it sent.
 * The line says which operation, how many, and how long each took, so the next burst is a measurement.
 *
 * Counted per wire attempt (a retry is a request too), by the operation's name, in numbers only: nothing
 * here reads a variable, a slug, a token or a response. State lives on `globalThis`, because the pages and
 * the route handlers are separate module graphs (`@/lib/async/detached`) and each sends requests of its own.
 *
 * Since 2026-12-14 the line also says what the request queues did (`@/lib/graphql`): how many requests had
 * to wait for a slot and for how long, how many gave up waiting because their deadline passed, and the
 * longest line of waiters. The limit of the queue was made to hold that day (it had let every request
 * started in one tick through), and whether six slots are then too few is a question for these numbers
 * and not for a guess. A minute in which nothing waited prints the line as it always was.
 */

interface Entry {
	count: number;
	failed: number;
	slow: number;
	totalMs: number;
}

const TRAFFIC = Symbol.for("maky.saleor-traffic");
const scope = globalThis as typeof globalThis & { [TRAFFIC]?: Map<string, Entry> };
const table = (): Map<string, Entry> => (scope[TRAFFIC] ??= new Map());

/** What the queues did since the last line, all module graphs together. */
export interface QueueWaits {
	/** Requests that found every slot taken and were given one later. */
	waited: number;
	/** The time those spent waiting, summed, and the longest single wait. */
	waitMs: number;
	maxWaitMs: number;
	/** Requests whose deadline passed while they waited: nothing of them reached Saleor. */
	gaveUp: number;
	/** The most requests waiting at one moment in one queue. */
	peakWaiting: number;
	/** Requests refused because the line was full or they had waited too long: nothing of them reached Saleor. */
	shed: number;
}

const QUEUE_WAITS = Symbol.for("maky.saleor-queue-waits");
const queueScope = globalThis as typeof globalThis & { [QUEUE_WAITS]?: QueueWaits };
const noWaits = (): QueueWaits => ({
	waited: 0,
	waitMs: 0,
	maxWaitMs: 0,
	gaveUp: 0,
	peakWaiting: 0,
	shed: 0,
});
const waits = (): QueueWaits => (queueScope[QUEUE_WAITS] ??= noWaits());

/** One request that had to wait for a slot: given one after `ms` (`admitted`), or gone when its deadline passed. */
export function recordSaleorQueueWait(ms: number, admitted: boolean): void {
	try {
		const entry = waits();
		if (admitted) {
			entry.waited += 1;
			entry.waitMs += ms;
		} else {
			entry.gaveUp += 1;
		}
		if (ms > entry.maxWaitMs) entry.maxWaitMs = ms;
	} catch {
		// A counter must never break a request.
	}
}

const SHED_AT = Symbol.for("maky.saleor-queue-shed-at");
const shedScope = globalThis as typeof globalThis & { [SHED_AT]?: number };

/** The moment as the clock of the process says it, without `Date.now()`, which a render may not read. */
const epochMs = (): number => performance.timeOrigin + performance.now();

/** One request refused by a queue that was full or kept it waiting too long. */
export function recordSaleorQueueShed(): void {
	try {
		waits().shed += 1;
		shedScope[SHED_AT] = epochMs();
	} catch {
		// A counter must never break a request.
	}
}

/**
 * Whether a queue in this process has refused a read lately. The proxy asks it before it hands a search
 * engine a page that would be built from refused reads: such a page is `noindex` with a 200, which a search
 * engine takes for "drop this page", and a 503 with `Retry-After` is what says "come back".
 */
export function saleorQueueShedding(windowMs = 15_000, now: number = epochMs()): boolean {
	const at = shedScope[SHED_AT];
	return at !== undefined && now - at <= windowMs;
}

/** Test seam. */
export function forgetSaleorQueueShed(): void {
	shedScope[SHED_AT] = undefined;
}

/** How many requests wait in a queue right now; the line keeps the most it was told. */
export function recordSaleorQueueDepth(waiting: number): void {
	try {
		const entry = waits();
		if (waiting > entry.peakWaiting) entry.peakWaiting = waiting;
	} catch {
		// A counter must never break a request.
	}
}

/** What the queues did since the last call, and the counters emptied. */
export function takeSaleorQueueWaits(): QueueWaits {
	const taken = { ...waits() };
	queueScope[QUEUE_WAITS] = noWaits();
	return taken;
}

/** A request slower than this counts as slow in the line. */
const SLOW_MS = 2_000;
/** Operations listed in a line, most requested first; the rest are summed. */
const LISTED = 12;

/** One request that went to Saleor and came back (or did not). Cheap, and it never throws. */
export function recordSaleorWire(operation: string, ms: number, ok: boolean): void {
	try {
		const map = table();
		let entry = map.get(operation);
		if (!entry) {
			// Bounded: an operation name is a literal in a document, never a visitor's input, but a bug must not grow this.
			if (map.size >= 200) return;
			entry = { count: 0, failed: 0, slow: 0, totalMs: 0 };
			map.set(operation, entry);
		}
		entry.count += 1;
		entry.totalMs += ms;
		if (!ok) entry.failed += 1;
		if (ms >= SLOW_MS) entry.slow += 1;
	} catch {
		// A counter must never break a request.
	}
}

/** What was recorded since the last call, and the table emptied. */
export function takeSaleorTraffic(): Map<string, Entry> {
	const taken = new Map(table());
	table().clear();
	return taken;
}

export function formatTrafficLine(
	taken: Map<string, Entry>,
	at: Date,
	seconds: number,
	queue?: QueueWaits,
): string | null {
	let total = 0;
	let failed = 0;
	let slow = 0;
	for (const entry of taken.values()) {
		total += entry.count;
		failed += entry.failed;
		slow += entry.slow;
	}
	// Requests that all gave up in the queue sent nothing, and that minute is the one to see.
	const queued = queue && (queue.waited > 0 || queue.gaveUp > 0 || queue.shed > 0) ? queue : null;
	if (total === 0 && !queued) return null;
	const queueNote = queued
		? ` | queue waited=${queued.waited}` +
			(queued.waited ? `(avg ${Math.round(queued.waitMs / queued.waited)}ms)` : "") +
			` gave_up=${queued.gaveUp} max_wait=${Math.round(queued.maxWaitMs)}ms peak_waiting=${
				queued.peakWaiting
			}` +
			(queued.shed ? ` shed=${queued.shed}` : "")
		: "";
	const ranked = [...taken.entries()].sort((a, b) => b[1].count - a[1].count);
	const listed = ranked
		.slice(0, LISTED)
		.map(
			([name, e]) =>
				`${name}=${e.count}(avg ${Math.round(e.totalMs / e.count)}ms${e.slow ? `, ${e.slow} slow` : ""}${
					e.failed ? `, ${e.failed} failed` : ""
				})`,
		);
	const rest = ranked.slice(LISTED).reduce((sum, [, e]) => sum + e.count, 0);
	return (
		`[saleor-traffic] t=${at.toISOString()} window=${seconds}s total=${total} failed=${failed} slow=${slow}` +
		`${listed.length ? ` | ${listed.join(" ")}` : ""}${rest ? ` | other=${rest}` : ""}${queueNote}`
	);
}

let stopRunning: (() => void) | undefined;

/** One line every `seconds` while there was traffic; one timer however often it is started. */
export function startSaleorTrafficLog(
	seconds: number,
	log: (line: string) => void = (line) => console.log(line),
): () => void {
	if (stopRunning) return stopRunning;
	const emit = (): void => {
		try {
			const line = formatTrafficLine(takeSaleorTraffic(), new Date(), seconds, takeSaleorQueueWaits());
			if (line) log(line);
		} catch {
			// Nothing to do about it here, and nothing it may break.
		}
	};
	const timer = setInterval(emit, seconds * 1000);
	timer.unref();
	stopRunning = () => {
		clearInterval(timer);
		stopRunning = undefined;
	};
	return stopRunning;
}
