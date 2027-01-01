import { type TypedDocumentString } from "../gql/graphql";
import { isWriteOperation } from "@/lib/graphql-operation";
import { saleorWriteDecision } from "@/lib/saleor/write-policy";
import {
	recordSaleorQueueDepth,
	recordSaleorQueueShed,
	recordSaleorQueueWait,
	recordSaleorWire,
} from "@/lib/saleor-traffic";

// ============================================================================
// Result Types - Explicit error handling without exceptions
// ============================================================================

/**
 * Error layers in order of occurrence:
 * 1. network - Failed to reach server (timeout, DNS, connection refused)
 * 2. http - Server responded with error status (4xx, 5xx)
 * 3. graphql - Query/mutation syntax or validation errors
 * 4. validation - Saleor domain errors (e.g., "email already exists")
 */
export type GraphQLErrorType = "network" | "http" | "graphql" | "validation" | "blocked";

export interface GraphQLError {
	type: GraphQLErrorType;
	message: string;
	/** HTTP status code (only for 'http' type) */
	statusCode?: number;
	/** Whether the request could succeed if retried */
	isRetryable: boolean;
	/** Original error for debugging */
	cause?: unknown;
	/**
	 * The caller's deadline was spent in the LOCAL Saleor queue, not on Saleor: the request never
	 * left this process, or it left so late that Saleor had under `FAIR_WIRE_MS` to answer.
	 * Still a `network` failure to every caller that only asks "did it work" — but it says
	 * nothing about Saleor, and the crawler preflight must not read it as an outage.
	 */
	queueStarved?: true;
	/** Saleor validation errors with field info (only for 'validation' type) */
	validationErrors?: ReadonlyArray<{
		field?: string | null;
		message: string;
		code?: string | null;
	}>;
}

/** Success result with data */
export interface GraphQLSuccess<T> {
	ok: true;
	data: T;
}

/** Error result with typed error */
export interface GraphQLFailure {
	ok: false;
	error: GraphQLError;
}

/** Result type - either success with data or failure with error */
export type GraphQLResult<T> = GraphQLSuccess<T> | GraphQLFailure;

// ============================================================================
// Helper functions
// ============================================================================

function networkError(message: string, cause?: unknown): GraphQLFailure {
	return {
		ok: false,
		error: { type: "network", message, isRetryable: true, cause },
	};
}

function httpError(statusCode: number, message: string): GraphQLFailure {
	return {
		ok: false,
		error: {
			type: "http",
			message,
			statusCode,
			isRetryable: statusCode >= 500 || statusCode === 429,
		},
	};
}

function graphqlError(messages: string[]): GraphQLFailure {
	return {
		ok: false,
		error: {
			type: "graphql",
			message: messages.join("\n"),
			isRetryable: false,
		},
	};
}

/**
 * Refused locally, before the wire. Not retryable: retrying changes nothing while
 * the policy holds. See `src/lib/saleor/write-policy.ts`.
 */
function blockedError(operationName: string, reason: string): GraphQLFailure {
	return {
		ok: false,
		error: { type: "blocked", message: `${operationName}: ${reason}`, isRetryable: false },
	};
}

function validationError(
	errors: ReadonlyArray<{ field?: string | null; message: string; code?: string | null }>,
): GraphQLFailure {
	return {
		ok: false,
		error: {
			type: "validation",
			message: errors.map((e) => e.message).join(", "),
			isRetryable: false,
			validationErrors: errors,
		},
	};
}

function success<T>(data: T): GraphQLSuccess<T> {
	return { ok: true, data };
}

/** User-friendly message for each error type */
export function getUserMessage(error: GraphQLError): string {
	switch (error.type) {
		case "network":
			return "Unable to connect to the store. Please check your internet connection.";
		case "http":
			if (error.statusCode === 401 || error.statusCode === 403) {
				return "You don't have permission to view this content.";
			}
			if (error.statusCode === 404) {
				return "The item you're looking for doesn't exist or has been removed.";
			}
			return "The store is temporarily unavailable. Please try again in a moment.";
		case "graphql":
			return "Something went wrong loading this page.";
		case "validation":
			return error.message || "Please check your input and try again.";
		case "blocked":
			// Unreachable for a customer: the deployed storefront is always allowed to
			// write. This is what a developer session pointed at production sees.
			return "This action is not available in this environment.";
	}
}

// ============================================================================
// Request Queue for Rate Limiting
// ============================================================================

/**
 * Who is waiting for a slot, in two lines.
 *
 * `page`: what a visitor's page is made of, the shelves of the home page, a category, a vehicle, the menu: a few
 * hundred different reads that every visitor shares, mostly answered from the cache, and that a customer takes
 * one after the other as they move through the shop.
 *
 * `entry`: the read of ONE product (`ProductDetails`, `ProductMarketPresence`). There are tens of thousands of
 * them, a robot that walks the catalogue asks for each in turn and none of them is in the cache, and it is the
 * only kind of read that a flood of different addresses can multiply without limit (2026-12-25: 73 718 different
 * pages from about 312 500). They are served when no page read waits, and in any case one slot in four, so a
 * product page is never starved, only slower while a flood lasts.
 *
 * The queue cannot tell a robot from a customer who opens a product page that is not cached. It can tell what
 * the read is for, and that is where the line is drawn.
 */
export type QueueLane = "page" | "entry";

/** One freed slot in this many goes to a waiting `entry` read even when `page` reads wait (see `QueueLane`). */
const ENTRY_SHARE_EVERY = 4;

/** Reads of one product by its address or id: the `entry` lane. Everything else is a `page` read. */
const ENTRY_OPERATIONS: ReadonlySet<string> = new Set(["ProductDetails", "ProductMarketPresence"]);

export function queueLaneFor(operationName: string): QueueLane {
	return ENTRY_OPERATIONS.has(operationName) ? "entry" : "page";
}

/** What a caller says about itself when it asks for a slot. */
type QueueTicket = {
	signal?: AbortSignal;
	/** May be refused when the line is full or the wait is long (a public read someone is waiting for). */
	shed: boolean;
	lane: QueueLane;
};

class RequestQueue {
	private readonly lines: Record<QueueLane, Array<() => void>> = { page: [], entry: [] };
	private servedSincePageEntry = 0;
	private activeRequests = 0;
	/** How long a slot is held, a running average of the last reads (`serviceMs`); `null` until it is known. */
	private slotMs: number | null = null;
	private slotSamples = 0;
	private readonly maxConcurrent: number;
	private readonly minDelayMs: number;
	private readonly maxWaiting: number;
	private readonly maxWaitMs: number;

	constructor(
		maxConcurrent: number = SALEOR_QUEUE_DEFAULTS.maxConcurrent,
		minDelayMs: number = SALEOR_QUEUE_DEFAULTS.minDelayMs,
		maxWaiting: number = SALEOR_QUEUE_DEFAULTS.maxWaiting,
		maxWaitMs: number = SALEOR_QUEUE_DEFAULTS.maxWaitMs,
	) {
		this.maxConcurrent = maxConcurrent;
		this.minDelayMs = minDelayMs;
		this.maxWaiting = maxWaiting;
		this.maxWaitMs = maxWaitMs;
	}

	/**
	 * `shed`: a read that a visitor is waiting for, which is better refused at once than held for as long
	 * as the line is. A caller that cannot be refused (a signed-in customer's own action, a walk of the
	 * catalogue that runs for minutes on purpose) says `shed: false` and waits as it always did.
	 */
	async enqueue<T>(fn: () => Promise<T>, ticket: QueueTicket): Promise<T> {
		const { signal } = ticket;
		// The slot is this job's from here on, and `release` gives it back whatever happens below.
		await this.acquireSlot(ticket);
		const granted = performance.now();

		try {
			// The slot can come free in the same tick the deadline passes. Starting the job
			// then would send a request after the caller had given up — which is exactly the
			// "it went out later anyway" failure.
			if (signal?.aborted) {
				throw new QueueWaitAbort(abortReason(signal));
			}
			// The floor is skipped rather than slept for zero: a `setTimeout(…, 0)` per query
			// is a macrotask hop on the render path for no reason once the floor is gone.
			if (this.minDelayMs <= 0) return await fn();
			const [result] = await Promise.all([fn(), sleep(this.minDelayMs)]);
			return result;
		} finally {
			this.noteSlotHeld(performance.now() - granted);
			this.releaseSlot();
		}
	}

	private noteSlotHeld(ms: number): void {
		this.slotSamples += 1;
		this.slotMs = this.slotMs === null ? ms : this.slotMs + (ms - this.slotMs) * 0.1;
	}

	/**
	 * How long a read that joins `lane` now would wait for its slot, by what the last reads have taken
	 * (Little's law: the line ahead of it, times the time a slot is held, over the slots). `null` while
	 * there are too few measurements to say, and then only the length of the line limits it.
	 *
	 * The `entry` line is served one slot in `ENTRY_SHARE_EVERY` while `page` reads wait, so it drains slower.
	 */
	private expectedWaitMs(lane: QueueLane): number | null {
		if (this.slotMs === null || this.slotSamples < 20) return null;
		const ahead = this.lines[lane].length + 1;
		const slotsForLine =
			lane === "entry" && this.lines.page.length > 0
				? Math.max(1, this.maxConcurrent / ENTRY_SHARE_EVERY)
				: this.maxConcurrent;
		return (ahead * Math.max(this.slotMs, 20)) / slotsForLine;
	}

	/**
	 * A slot, held from the moment this resolves, or the caller's deadline — whichever comes first.
	 *
	 * The slot is counted HERE, in the same synchronous step that found it free. It used to be
	 * counted by `enqueue` after an `await`: every job started in one tick (a `Promise.all` over
	 * forty categories, a page's parallel reads) looked at the count before any of them had raised
	 * it, found a slot free, and all of them went to Saleor past a limit of six. The limit held
	 * only between jobs that arrived one at a time, which is not how a render asks (external code
	 * review 2026-12-12, PERF-02; the frontend audit of 2026-12-13 found it again as M-04).
	 *
	 * The wait used to be unbounded: with every slot held by a slow Saleor, a query carrying a
	 * 1.5 s deadline sat in this queue for as long as the slow ones took, and only noticed its
	 * deadline once a slot came free. On 2026-09-25 a Googlebot request for a product page took
	 * 43.8 s that way. A caller that gave up leaves the queue at once; one without a deadline
	 * waits as before.
	 */
	private acquireSlot({ signal, shed, lane }: QueueTicket): Promise<void> {
		const line = this.lines[lane];
		// An `entry` line is bounded as the budget says; a `page` line is allowed twice as much, because
		// what waits there is what the visitor came for.
		const factor = lane === "page" ? 2 : 1;
		const maxWaiting = this.maxWaiting * factor;
		const maxWaitMs = this.maxWaitMs * factor;
		if (this.activeRequests < this.maxConcurrent) {
			this.activeRequests++;
			return Promise.resolve();
		}
		if (signal?.aborted) return Promise.reject(new QueueWaitAbort(abortReason(signal)));
		// The line itself is bounded for a request that may be refused. On 2026-12-25 a robot sent 42 582
		// requests in ten minutes (about 1 000 is usual), every one of them a cold page with several
		// Saleor reads, and the line grew to 886 waiting at an average of 30 s while Saleor answered each
		// read in 0.5 s. The pages came back 200 with grey blocks where the products were. A visitor is
		// better served by a refusal in a millisecond (the page says "temporarily unavailable" and
		// remembers it for seconds, `@/lib/cache-fault`) than by a block that stays grey for 30 s.
		if (shed && maxWaiting > 0 && line.length >= maxWaiting) {
			recordSaleorQueueShed();
			return Promise.reject(new QueueWaitAbort(new Error(`the line for Saleor is full (${maxWaiting})`)));
		}
		// A line that cannot drain inside the budget serves nobody: every read in it gives up at the end of
		// the budget, the last ones just before their turn, and the slots go to reads whose callers have
		// gone. So a read is refused at the door when the reads ahead of it will not be through in time.
		const expected = shed && maxWaitMs > 0 ? this.expectedWaitMs(lane) : null;
		if (expected !== null && expected > maxWaitMs) {
			recordSaleorQueueShed();
			return Promise.reject(
				new QueueWaitAbort(
					new Error(`the line for Saleor would take ${Math.round(expected)} ms (budget ${maxWaitMs} ms)`),
				),
			);
		}
		const waitingSince = performance.now();
		return new Promise((resolve, reject) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const leave = () => {
				const index = line.indexOf(admit);
				if (index !== -1) line.splice(index, 1);
				signal?.removeEventListener("abort", onAbort);
				clearTimeout(timer);
			};
			const onAbort = () => {
				leave();
				recordSaleorQueueWait(performance.now() - waitingSince, false);
				reject(new QueueWaitAbort(abortReason(signal!)));
			};
			const admit = () => {
				signal?.removeEventListener("abort", onAbort);
				clearTimeout(timer);
				recordSaleorQueueWait(performance.now() - waitingSince, true);
				resolve();
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			// A read without a deadline of its own is given one for the wait, so that no visitor waits for a
			// slot longer than this however long the line is. It ends the wait only: a request that has a slot
			// is never cut off by it.
			if (shed && maxWaitMs > 0) {
				timer = setTimeout(() => {
					leave();
					recordSaleorQueueShed();
					reject(new QueueWaitAbort(new Error(`no Saleor slot came free in ${maxWaitMs} ms`)));
				}, maxWaitMs);
			}
			line.push(admit);
			recordSaleorQueueDepth(this.lines.page.length + this.lines.entry.length);
		});
	}

	/**
	 * A finished job's slot goes straight to the job that has waited longest: the count does not
	 * drop in between, so a job that arrives in that instant cannot take the slot ahead of it.
	 * Only when nobody waits does the slot come free.
	 */
	private releaseSlot(): void {
		const next = this.takeNext();
		if (next) next();
		else this.activeRequests--;
	}

	/**
	 * `page` reads first, one slot in `ENTRY_SHARE_EVERY` to an `entry` read that waits, and every slot to
	 * whichever line is not empty when the other is. Inside a line, the one that has waited longest.
	 */
	private takeNext(): (() => void) | undefined {
		const { page, entry } = this.lines;
		if (entry.length > 0 && (page.length === 0 || this.servedSincePageEntry >= ENTRY_SHARE_EVERY - 1)) {
			this.servedSincePageEntry = 0;
			return entry.shift();
		}
		const next = page.shift();
		if (next) this.servedSincePageEntry += 1;
		return next;
	}
}

/**
 * The least time Saleor must have had on the wire before a deadline abort counts against it.
 * A product read answers in ~0.1–0.3 s; a request that got a slot with less than this left of
 * its budget, after waiting longer than that in the queue, was starved here, not refused there.
 */
const FAIR_WIRE_MS = 2_000;

/**
 * The caller's deadline passed while the job was still waiting for a slot — nothing was sent.
 *
 * Its own class so `executeGraphQL` can tell it from a request that went out and timed out.
 * The distinction matters where the answer becomes a status: route handlers and pages run in
 * separate bundles, each with its own queue, so a queue full of sitemap walks can make a product
 * read wait while Saleor itself is healthy (review of the crawler preflight, 2026-09-27).
 */
class QueueWaitAbort extends Error {
	constructor(readonly reason: Error) {
		super(`gave up waiting for a Saleor slot: ${reason.message}`);
		this.name = "QueueWaitAbort";
	}
}

function abortReason(signal: AbortSignal): Error {
	return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

/**
 * A pause that also ends when `signal` aborts.
 *
 * The retry backoff (1 s, 2 s, 4 s) used to be a plain timer: a caller whose deadline passed in
 * the middle of it waited out the whole pause, and only then found out it had given up.
 */
function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
	if (!signal) return new Promise((resolve) => setTimeout(resolve, ms));
	if (signal.aborted) return Promise.resolve();
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal.addEventListener("abort", done, { once: true });
	});
}

/**
 * The longest pause a `Retry-After` header may impose. Saleor or Cloudflare answering "retry
 * after 120" used to hold the render for two minutes per attempt when the caller set no deadline.
 */
const MAX_RETRY_AFTER_MS = 5_000;

/** The pause before retry `attempt + 1`: the header when it is a sane number of seconds, else backoff. */
export function retryPauseMs(attempt: number, retryAfter: string | null, delayMs: number): number {
	const backoff = delayMs * Math.pow(2, attempt);
	if (!retryAfter) return backoff;
	const seconds = Number(retryAfter.trim());
	// An HTTP date, an empty value or garbage: back off as for any other failure.
	if (!Number.isFinite(seconds) || seconds < 0) return backoff;
	return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
}

function formatVariablesForLog(variables: Record<string, unknown>): string {
	const parts: string[] = [];
	for (const [key, value] of Object.entries(variables)) {
		if (value === undefined || value === null) continue;
		const strValue = typeof value === "string" ? value : JSON.stringify(value);
		const truncated = strValue.length > 30 ? strValue.slice(0, 30) + "…" : strValue;
		parts.push(`${key}=${truncated}`);
	}
	return parts.length > 0 ? `(${parts.join(", ")})` : "";
}

/**
 * How hard the storefront is willing to lean on Saleor.
 *
 * These were `3` concurrent and a `200 ms` floor held under `Promise.all` — so every query
 * occupied its slot for 200 ms no matter how fast Saleor answered. Saleor is OUR OWN box
 * (`api.maky.store`): measured 2026-09-22 it returns a product query in 35 ms and serves 24
 * concurrent in 0.32 s without effort. The old pair therefore bought nothing and cost a flat
 * ~170 ms of idle wait on every page of the site, plus a site-wide ceiling of 15 queries per
 * second. Removing it took a warm page from 204 ms to 22 ms and 24 concurrent visits from
 * 1.99 s to 0.26 s.
 *
 * 2026-11-04: twelve was too many once the queries were no longer cheap. A restart sent a COUNT per
 * category and per maker in every market, a client deadline does not cancel a query in Saleor, and the
 * database behind it ran ~45 of them at once (3 s each) while about 300 requests a minute came from this
 * box and a third of them ended as 499. Six slots keep the cheap reads (35 ms) as fast as before and cap
 * what the expensive ones can pile up.
 *
 * They stay configurable, because the numbers belong to this deployment and not to the code:
 * a hosted Saleor with a published rate limit would want the floor back.
 */
const SALEOR_QUEUE_DEFAULTS = { maxConcurrent: 6, minDelayMs: 0, maxWaiting: 150, maxWaitMs: 5_000 } as const;

/**
 * A setting that is not a usable number falls back rather than being passed on.
 *
 * `parseInt("")` is `NaN`, and `activeRequests < NaN` is false for every value — so one
 * mistyped env var would have parked every Saleor query in the queue forever and taken the
 * storefront down with no error anywhere. The old code passed `parseInt` straight through.
 */
function queueSetting(raw: string | undefined, fallback: number, minimum: number): number {
	const parsed = Number.parseInt(raw ?? "", 10);
	return Number.isFinite(parsed) && parsed >= minimum ? parsed : fallback;
}

const SALEOR_QUEUE = {
	maxConcurrent: queueSetting(
		process.env.SALEOR_MAX_CONCURRENT_REQUESTS,
		SALEOR_QUEUE_DEFAULTS.maxConcurrent,
		1,
	),
	minDelayMs: queueSetting(process.env.SALEOR_MIN_REQUEST_DELAY_MS, SALEOR_QUEUE_DEFAULTS.minDelayMs, 0),
	// 0 switches the bound off. Six slots at about 0.5 s a read clear 12 reads a second, so 150 waiting is about
	// 12 s of line and 5 s is what a read may wait whatever the line: a burst of a hundred reads from a restart
	// or a busy minute fits in both, a flood does not.
	maxWaiting: queueSetting(process.env.SALEOR_MAX_WAITING_REQUESTS, SALEOR_QUEUE_DEFAULTS.maxWaiting, 0),
	maxWaitMs: queueSetting(process.env.SALEOR_MAX_QUEUE_WAIT_MS, SALEOR_QUEUE_DEFAULTS.maxWaitMs, 0),
} as const;

/**
 * What the queue is actually running with, for the boot log.
 *
 * Reported rather than assumed: both settings are read from the environment, they change
 * nothing observable from the outside when they are wrong, and the failure they produce is a
 * site that is merely slow. That is exactly the class of setting `src/instrumentation.ts`
 * exists to print.
 */
export function saleorQueueSettings(): {
	maxConcurrent: number;
	minDelayMs: number;
	maxWaiting: number;
	maxWaitMs: number;
} {
	return { ...SALEOR_QUEUE };
}

/**
 * One queue per module graph, on purpose. The pages, the route handlers, the proxy and the
 * instrumentation are separate bundles of one process, each with its own copy of this module and
 * so its own slots: the process can have `maxConcurrent` requests at Saleor from each of them at
 * once. One queue for the whole process was considered when the limit was made to hold
 * (2026-12-14) and left out: a sitemap walk or a warm-up after a restart keeps every slot busy
 * for minutes, and a product read with a 1.5 s deadline would then wait behind it. With fewer
 * slots that is what happened (281 and 288 product-presence deadlines starved in the queue of a
 * bridge that had 3 and 4, 2026-11-28). What the queues do together is in the `[saleor-traffic]`
 * line, which is the place to decide it from.
 */
const requestQueue = new RequestQueue(
	SALEOR_QUEUE.maxConcurrent,
	SALEOR_QUEUE.minDelayMs,
	SALEOR_QUEUE.maxWaiting,
	SALEOR_QUEUE.maxWaitMs,
);

function getRetryConfig() {
	const buildRetries = process.env.NEXT_BUILD_RETRIES;
	const timeoutMs = parseInt(process.env.SALEOR_REQUEST_TIMEOUT_MS || "15000", 10);

	if (buildRetries !== undefined) {
		return { maxRetries: parseInt(buildRetries, 10), delayMs: 500, timeoutMs };
	}
	return { maxRetries: 3, delayMs: 1000, timeoutMs };
}

/**
 * The caller's deadline, if any, composed with the transport's own per-attempt ceiling.
 * `release()` ends the ceiling only — see `fetchWithTimeout` for why the caller link stays.
 */
function attemptSignal(caller: AbortSignal | null | undefined, timeoutMs: number) {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

	// Compose rather than replace. A caller deadline used to be discarded here, so
	// the only thing that could stop a request was this transport's own 15 s
	// ceiling — far too long for a read-back a shopper is waiting on.
	//
	// Composed by hand rather than with `AbortSignal.any`, which Node 24 has but
	// the configured TS lib does not describe. Doing it explicitly also makes the
	// listener removal below visible, and an un-removed abort listener on a
	// long-lived caller signal is a leak.
	const onCallerAbort = () => controller.abort(caller?.reason);
	if (caller?.aborted) {
		controller.abort(caller.reason);
	} else {
		caller?.addEventListener("abort", onCallerAbort, { once: true });
	}

	return { signal: controller.signal, release: () => clearTimeout(timeoutId) };
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
	const attempt = attemptSignal(init.signal, timeoutMs);
	try {
		return await fetch(url, { ...init, signal: attempt.signal });
	} finally {
		// Only the timeout is released here. The caller link stays attached on
		// purpose: `fetch` resolves when the HEADERS arrive, and the body is read
		// later by the caller. Detaching now would leave that read — and its
		// socket — unabortable, which is the hole this is closing.
		attempt.release();
	}
}

/**
 * The bound on reading a response body. The per-attempt ceiling ends when the headers arrive,
 * so without a caller deadline the body read used to have no bound at all: a server that sent
 * headers and then stalled held the render indefinitely.
 */
function bodyDeadline(signal: AbortSignal | null | undefined): AbortSignal {
	return signal ?? AbortSignal.timeout(getRetryConfig().timeoutMs);
}

// ============================================================================
// Core Fetch with Retry
// ============================================================================

type FetchResult = GraphQLSuccess<Response> | GraphQLFailure;

/**
 * `cookies()` outside a request scope. Next raises this when a route is being
 * prerendered, and it happens BEFORE any request is built — which is the only
 * reason an unauthenticated fallback is safe.
 */
function isDynamicServerError(error: unknown): boolean {
	return (
		error instanceof Error &&
		((error as Error & { digest?: string }).digest === "DYNAMIC_SERVER_USAGE" ||
			error.message?.includes("cookies") ||
			error.message?.includes("Dynamic server usage"))
	);
}

/** The auth client, or a throw that `isDynamicServerError` can classify. */
async function getServerAuthClientSafely() {
	const { getServerAuthClient } = await import("@/lib/auth/server");
	return await getServerAuthClient();
}

/**
 * Reject as soon as `signal` aborts, rather than waiting for `promise`.
 *
 * This does not cancel the underlying read — nothing can, once the body stream
 * is in flight — but it stops the CALLER waiting past its deadline, and the
 * response is discarded rather than acted on. Used only for the body read; the
 * request itself is genuinely aborted through `AbortSignal`.
 */
function withSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
	});
}

async function fetchWithRetry(
	input: RequestInit,
	withAuth: boolean,
	operationName: string,
	variablesForLog?: string,
	/**
	 * Retry budget for THIS request. Zero means one wire attempt and no more.
	 *
	 * A retry is only safe when replaying the request cannot change anything, and
	 * that is a property of the operation, not of the transport — see
	 * `retriesFor()`.
	 */
	retryBudget?: number,
): Promise<FetchResult> {
	const url = process.env.NEXT_PUBLIC_SALEOR_API_URL;
	if (!url) {
		return networkError("Missing NEXT_PUBLIC_SALEOR_API_URL env variable");
	}

	const config = getRetryConfig();
	const { delayMs, timeoutMs } = config;
	const maxRetries = retryBudget ?? config.maxRetries;

	for (let attempt = 0; attempt <= maxRetries; attempt++) {
		const wireStarted = performance.now();
		try {
			let response: Response;

			if (withAuth) {
				// The fallback belongs to OBTAINING the client, never to the request.
				//
				// This try used to wrap the `fetchWithAuth` call as well, so any
				// rejection from the request itself whose message merely mentioned
				// "cookies" was answered by re-sending the identical body through
				// `fetchWithTimeout`. For `checkoutLinesAdd` — which is not
				// idempotent — that is a second line in the customer's basket, from
				// the one place in this file that exists to stop exactly that.
				//
				// Getting the client is strictly before anything is sent, so falling
				// back there is safe. Everything after it must propagate.
				let client: Awaited<ReturnType<typeof getServerAuthClientSafely>> | null;
				try {
					client = await getServerAuthClientSafely();
				} catch (authError) {
					if (!isDynamicServerError(authError)) throw authError;
					client = null;
				}

				if (client) {
					// The same per-attempt ceiling as the public path. Until 2026-09-26 the
					// authenticated path had only the caller's deadline, and most callers set
					// none — a signed-in customer's request could wait on Saleor indefinitely.
					const attempt = attemptSignal(input.signal, timeoutMs);
					try {
						response = await client.fetchWithAuth(url, { ...input, signal: attempt.signal });
					} finally {
						attempt.release();
					}
				} else {
					response = await fetchWithTimeout(url, input, timeoutMs);
				}
			} else {
				response = await fetchWithTimeout(url, input, timeoutMs);
			}

			// A 429 is Saleor (or what stands before it) refusing the request: it is retried below
			// like a 5xx, and it was counted as a success in the traffic line (frontend audit
			// 2026-12-13, M-22), so a throttled minute read as a healthy one.
			recordSaleorWire(
				operationName,
				performance.now() - wireStarted,
				response.status < 500 && response.status !== 429,
			);

			// Retry on 429 (rate limit) or 5xx (server errors)
			if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
				const retryDelayMs = retryPauseMs(attempt, response.headers.get("Retry-After"), delayMs);
				console.warn(
					`[GraphQL] ${operationName}${variablesForLog ? ` ${variablesForLog}` : ""}: HTTP ${
						response.status
					} - retrying in ${retryDelayMs}ms (attempt ${attempt + 1}/${maxRetries})`,
				);
				await sleep(retryDelayMs, input.signal);
				// The deadline may have passed during the pause; nobody is waiting for another try.
				if (input.signal?.aborted) {
					return networkError(`${operationName}: deadline exceeded`);
				}
				continue;
			}

			return success(response);
		} catch (error) {
			// undici rejects with the abort REASON verbatim, so a deadline that
			// aborts with `AbortSignal.timeout` surfaces as TimeoutError, not
			// AbortError. Matching only the latter silently reclassified it.
			const isTimeout =
				error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
			recordSaleorWire(operationName, performance.now() - wireStarted, false);
			// The caller has stopped waiting. Retrying would put another request on
			// the wire for an answer nobody will read.
			if (input.signal?.aborted) {
				return networkError(`${operationName}: deadline exceeded`, error);
			}
			if (attempt < maxRetries) {
				const errorType = isTimeout ? `Timeout (>${timeoutMs}ms)` : "Network error";
				console.warn(
					`[GraphQL] ${operationName}${
						variablesForLog ? ` ${variablesForLog}` : ""
					}: ${errorType} - retrying (attempt ${attempt + 1}/${maxRetries})`,
				);
				await sleep(delayMs * Math.pow(2, attempt), input.signal);
				if (input.signal?.aborted) {
					return networkError(`${operationName}: deadline exceeded`, error);
				}
				continue;
			}
			return networkError(
				`${operationName}: ${isTimeout ? "Request timed out" : "Failed to connect to Saleor API"}`,
				error,
			);
		}
	}

	return networkError(`${operationName}: Max retries exceeded`);
}

// ============================================================================
// GraphQL Execution
// ============================================================================

/**
 * How many times this operation may be put on the wire again.
 *
 * Queries retry: asking twice cannot change anything. **Mutations do not**,
 * because a replay is not a repeat of the question but a repeat of the WRITE —
 * and `fetchWithRetry` retries on a timeout, which is exactly the case where the
 * request most likely did reach Saleor.
 *
 * Measured against live Saleor on 2026-09-05, sending the same
 * `checkoutLinesAdd` three times on one checkout:
 *
 *     quantity 1 → 2 → 3
 *
 * So with the default budget of three retries, one add-to-cart click whose
 * response was lost could put four of an item in a customer's basket. The same
 * argument applies to every payment and order mutation in the checkout.
 *
 * A caller with a genuinely idempotent mutation can opt back in with
 * `retry: true`; nothing in this repo currently needs to.
 */
function retriesFor(operationSource: string, explicit: boolean | undefined): number | undefined {
	if (explicit === true) return undefined; // the configured default
	if (explicit === false) return 0;
	// Same classifier the write guard uses, so the two can never disagree about
	// whether a document is a write. See `src/lib/graphql-operation.ts`.
	return isWriteOperation(operationSource) ? 0 : undefined;
}

type GraphQLOptions<Variables> = {
	headers?: HeadersInit;
	cache?: RequestCache;
	revalidate?: number;
	/**
	 * Data-cache tags for this fetch, so `/api/revalidate` can expire it by name.
	 *
	 * Only for reads made OUTSIDE a `"use cache"` function — inside one, `cacheTag()` is
	 * the tool. The vehicle-page offer is the case that needs it: it is fetched at request
	 * time under `revalidate: 300`, and without a tag nothing could purge it, so a price
	 * change or a withdrawal reached every other surface and stayed stale there.
	 */
	tags?: readonly string[];
	/**
	 * Override the retry decision. Mutations default to no retries; queries to
	 * the configured budget. See `retriesFor()`.
	 */
	retry?: boolean;
	/**
	 * A caller deadline. Honoured on BOTH transport paths — it reaches the
	 * authenticated one because the auth SDK spreads `RequestInit` into its own
	 * `fetch` — and it also covers waiting for a queue slot and reading the
	 * response body, which are the two places a "timeout" used not to reach.
	 */
	signal?: AbortSignal;
	/**
	 * The operation to execute, for a document that carries several (the B2B readiness probe: one query executed,
	 * the documents it checks only validated). Sent only when given; a document with one operation needs none, and
	 * a name guessed from the text could pick the wrong one.
	 */
	operationName?: string;
	/**
	 * A read that may wait for a Saleor slot as long as it takes: a walk of the whole catalogue for a sitemap
	 * or a feed, which runs for minutes on purpose and has nobody waiting at the other end. Every other public
	 * read gives up at once when the line for Saleor is full, or after a few seconds in it
	 * (`SALEOR_QUEUE_DEFAULTS`), and the page it belongs to says "temporarily unavailable". A signed-in
	 * customer's request is never refused this way, with or without the flag.
	 */
	patient?: boolean;
} & (Variables extends Record<string, never> ? { variables?: never } : { variables: Variables });

type GraphQLResponse<T> = { data: T } | { errors: readonly { message: string }[] };

/**
 * Internal base GraphQL executor. Returns a Result type.
 */
async function executeGraphQL<Result, Variables>(
	operation: TypedDocumentString<Result, Variables>,
	options: GraphQLOptions<Variables> & { withAuth: boolean },
): Promise<GraphQLResult<Result>> {
	const { variables, headers, cache, revalidate, tags, withAuth, retry, signal, patient } = options;
	const selectedOperation = options.operationName;

	const operationName =
		selectedOperation ??
		(operation.toString().match(/(?:query|mutation)\s+(\w+)/)?.[1] || "UnknownOperation");
	const variablesForLog = variables ? formatVariablesForLog(variables) : undefined;

	if (process.env.NODE_ENV === "development" && process.env.DEBUG_CACHE) {
		console.log(
			`[GraphQL] ${operationName} | cache: ${cache || "default"} | revalidate: ${revalidate || "none"}`,
		);
	}

	// A write is refused here, before the request queue: a blocked mutation must not
	// take a concurrency slot, and must never reach the wire. Reads are untouched.
	if (isWriteOperation(operation.toString())) {
		const decision = saleorWriteDecision();
		if (!decision.allowed) {
			return blockedError(operationName, decision.reason);
		}
	}

	const input = {
		method: "POST",
		headers: { "Content-Type": "application/json", ...headers },
		body: JSON.stringify({
			query: operation.toString(),
			...(variables && { variables }),
			...(selectedOperation && { operationName: selectedOperation }),
		}),
		cache,
		next: { revalidate, ...(tags?.length ? { tags: [...tags] } : {}) },
		signal,
	};

	// When the job waited, and when it went on the wire: a deadline spent in the queue is a fact
	// about this process, not about Saleor (`queueStarved`).
	const queuedAt = performance.now();
	let sentAt: number | null = null;
	const starved = (): boolean => {
		if (sentAt === null) return true;
		const onWire = performance.now() - sentAt;
		return onWire < FAIR_WIRE_MS && sentAt - queuedAt > onWire;
	};
	const starvedFailure = (failure: GraphQLFailure): GraphQLFailure =>
		signal?.aborted && starved() ? { ok: false, error: { ...failure.error, queueStarved: true } } : failure;

	let fetchResult: FetchResult;
	try {
		fetchResult = await requestQueue.enqueue(
			() => {
				sentAt = performance.now();
				return fetchWithRetry(
					input,
					withAuth,
					operationName,
					variablesForLog,
					retriesFor(operation.toString(), retry),
				);
			},
			{ signal, shed: !withAuth && !patient, lane: queueLaneFor(operationName) },
		);
	} catch (error) {
		// The queue refused to start an expired job — nothing reached Saleor — or the fetch aborted.
		if (error instanceof QueueWaitAbort) {
			return {
				ok: false,
				error: {
					type: "network",
					message: `${operationName}: ${
						error.reason.message.startsWith("the line for Saleor") ||
						error.reason.message.startsWith("no Saleor slot")
							? `refused, ${error.reason.message}`
							: "deadline exceeded before a Saleor slot came free"
					}`,
					isRetryable: true,
					cause: error,
					queueStarved: true,
				},
			};
		}
		return starvedFailure(networkError(`${operationName}: deadline exceeded`, error));
	}

	if (!fetchResult.ok) {
		return starvedFailure(fetchResult);
	}

	const response = fetchResult.data;
	const readUntil = bodyDeadline(signal);

	if (!response.ok) {
		const body = await withSignal(response.text(), readUntil).catch(() => "");
		return httpError(response.status, `HTTP ${response.status}: ${response.statusText}\n${body}`);
	}

	// Parsing is guarded because a 2xx does not promise JSON. An nginx or
	// Cloudflare error page, or a truncated body, raises SyntaxError here — and
	// this function has no outer try, so it used to propagate through every
	// caller (none of which catch) and surface at src/app/error.tsx AFTER the
	// shell had flushed: HTTP 200 with an error body, and the one failure mode
	// that was neither `{ok:false}` nor `null`. `executeRawGraphQL` has always
	// handled it; the two executors had divergent contracts for the same failure.
	let body: GraphQLResponse<Result>;
	try {
		// Reading the body is a second, unbounded wait — a server can answer headers
		// promptly and then stall the stream. It sits outside `fetchWithRetry`, so it
		// used to be covered by no timeout at all.
		body = (await withSignal(response.json(), readUntil)) as GraphQLResponse<Result>;
	} catch (error) {
		if (readUntil.aborted) {
			return starvedFailure(networkError(`${operationName}: response body did not arrive in time`, error));
		}
		return networkError(
			`invalid JSON in a ${response.status} response: ${error instanceof Error ? error.message : "unknown"}`,
			error,
		);
	}

	if (body == null || typeof body !== "object") {
		return graphqlError([
			`response body was ${body === null ? "null" : typeof body}, not a GraphQL response`,
		]);
	}

	if ("errors" in body) {
		return graphqlError(body.errors.map((e) => e.message));
	}

	// `{"data": null}` with no `errors` key is a contract violation, not an
	// answer. It used to return `{ok:true, data:null}` and callers would then
	// dereference it — `result.data.product` — and throw a TypeError.
	if (body.data == null) {
		return graphqlError(["response carried neither data nor errors"]);
	}

	return success(body.data);
}

/**
 * Execute a GraphQL query for public data (no user authentication).
 *
 * Use this for:
 * - Product queries (listings, details, search)
 * - Category/collection queries
 * - Menu queries
 * - Any public storefront data
 *
 * Returns a Result type - check `result.ok` before accessing `result.data`.
 */
export async function executePublicGraphQL<Result, Variables>(
	operation: TypedDocumentString<Result, Variables>,
	options: GraphQLOptions<Variables>,
): Promise<GraphQLResult<Result>> {
	return executeGraphQL(operation, { ...options, withAuth: false });
}

/**
 * Execute a GraphQL query/mutation with user authentication.
 *
 * Use this for:
 * - CurrentUser queries (me, orders, addresses)
 * - Checkout mutations (add to cart, update lines)
 * - Any query that returns user-specific data
 *
 * Returns a Result type - check `result.ok` before accessing `result.data`.
 */
export async function executeAuthenticatedGraphQL<Result, Variables>(
	operation: TypedDocumentString<Result, Variables>,
	options: GraphQLOptions<Variables>,
): Promise<GraphQLResult<Result>> {
	return executeGraphQL(operation, { ...options, withAuth: true });
}

// ============================================================================
// Raw GraphQL Execution (for API routes without codegen)
// ============================================================================

interface RawGraphQLOptions {
	query: string;
	variables?: Record<string, unknown>;
	headers?: HeadersInit;
}

/**
 * Execute a raw GraphQL mutation without codegen types.
 * Use this for API routes (auth, etc.) that don't use codegen.
 *
 * @example
 * const result = await executeRawGraphQL({
 *   query: `mutation Register($input: AccountRegisterInput!) { ... }`,
 *   variables: { input: { email, password } },
 * });
 *
 * if (!result.ok) {
 *   return NextResponse.json({ error: result.error.message }, { status: 400 });
 * }
 *
 * // Access mutation result
 * const { accountRegister } = result.data;
 * if (accountRegister.errors?.length) {
 *   return validationErrorResponse(accountRegister.errors);
 * }
 */
export async function executeRawGraphQL<T = unknown>(options: RawGraphQLOptions): Promise<GraphQLResult<T>> {
	const url = process.env.NEXT_PUBLIC_SALEOR_API_URL;
	if (!url) {
		return networkError("Missing NEXT_PUBLIC_SALEOR_API_URL env variable");
	}

	const { query, variables, headers } = options;
	const operationName = query.match(/(?:query|mutation)\s+(\w+)/)?.[1] || "RawOperation";

	// This executor has its own `fetch`, so it needs its own guard — the one in
	// `executeGraphQL` does not cover it.
	if (isWriteOperation(query)) {
		const decision = saleorWriteDecision();
		if (!decision.allowed) {
			return blockedError(operationName, decision.reason);
		}
	}

	try {
		// This executor used to have no timeout at all: not on the request, not on the body.
		const { timeoutMs } = getRetryConfig();
		const response = await fetchWithTimeout(
			url,
			{
				method: "POST",
				headers: { "Content-Type": "application/json", ...headers },
				body: JSON.stringify({ query, variables }),
			},
			timeoutMs,
		);
		const readUntil = bodyDeadline(undefined);

		if (!response.ok) {
			const body = await withSignal(response.text(), readUntil).catch(() => "");
			return httpError(response.status, `HTTP ${response.status}: ${response.statusText}\n${body}`);
		}

		const body = (await withSignal(response.json(), readUntil)) as GraphQLResponse<T>;

		if ("errors" in body) {
			return graphqlError(body.errors.map((e) => e.message));
		}

		return success(body.data);
	} catch (error) {
		return networkError(`${operationName}: Failed to execute`, error);
	}
}

/**
 * Helper to create a validation error result from Saleor mutation errors.
 * Use after checking the mutation response for domain errors.
 *
 * @example
 * const { accountRegister } = result.data;
 * if (accountRegister.errors?.length) {
 *   return asValidationError(accountRegister.errors);
 * }
 */
export function asValidationError(
	errors: ReadonlyArray<{ field?: string | null; message: string; code?: string | null }>,
): GraphQLFailure {
	return validationError(errors);
}

// ============================================================================
// Legacy exports (for gradual migration)
// ============================================================================

// Re-export error types for backwards compatibility during migration
export type SaleorErrorType = GraphQLErrorType;

/**
 * @deprecated Use Result pattern instead. This class is kept for gradual migration.
 */
export class SaleorError extends Error {
	public readonly type: SaleorErrorType;
	public readonly statusCode?: number;
	public readonly isRetryable: boolean;

	constructor(
		message: string,
		options: {
			type: SaleorErrorType;
			statusCode?: number;
			isRetryable?: boolean;
			cause?: unknown;
		},
	) {
		super(message, { cause: options.cause });
		this.name = "SaleorError";
		this.type = options.type;
		this.statusCode = options.statusCode;
		this.isRetryable = options.isRetryable ?? (options.type === "network" || options.type === "http");
		Object.setPrototypeOf(this, new.target.prototype);
	}

	get userMessage(): string {
		return getUserMessage({
			type: this.type,
			message: this.message,
			statusCode: this.statusCode,
			isRetryable: this.isRetryable,
		});
	}
}
