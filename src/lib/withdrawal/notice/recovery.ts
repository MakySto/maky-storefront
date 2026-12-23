import "server-only";
import { checkNotice, sendNotice, type NoticeOutcome } from "../../forms/withdrawal-notice-client";
import { withdrawalAttemptsDir } from "../contract";
import {
	clearProgress,
	IN_FLIGHT_MS,
	leaseAttempt,
	openAttempts,
	readAttempt,
	settleAttempt,
	sweepSettled,
	UNSETTLED_KEPT_MS,
	writeProgress,
	type Attempt,
	type HoldReason,
	type OpenAttempt,
} from "./attempt-store";

/**
 * Finishing confirmed notices without the customer.
 *
 * A customer who pressed "Potvrdiť odstúpenie od zmluvy" has given notice. If the answer of the CMS was
 * lost, or this server stopped before the request left, the notice must not wait for that customer to
 * come back. So the server asks first whether the CMS has exactly this notice, and only when the CMS
 * says that it does not are the same bytes sent again: the same identity, the same time, the same text.
 *
 * It needs no session and reads nobody's orders. It goes on while new notices are switched off, because
 * the ones in the store were confirmed before that. What it cannot finish it leaves for a person, with
 * the reason, and it never deletes a notice nobody has.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** Pauses after each unfinished try; the last one repeats. Together with the limit about three days. */
const PAUSES = [1, 2, 5, 15, 30, 60, 120, 240, 360].map((minutes) => minutes * MINUTE);
const MAX_TRIES = 20;
/** Every notice older than this is a person's business too, even while the server still tries. */
const OLD_MS = HOUR;

/** Refusals of the notice itself. Sending the same bytes again cannot end differently. */
const FINAL_REFUSALS: ReadonlySet<string> = new Set([
	"INVALID_REQUEST",
	"INVALID_REQUEST_BODY",
	"BODY_TOO_LARGE",
	"WITHDRAWAL_EXPERIENCE_REQUIRED",
	"WITHDRAWAL_EXPERIENCE_UNAVAILABLE",
]);

type Step =
	| { readonly done: true }
	| { readonly done: false; readonly last: string; readonly held: HoldReason | null };

const describe = (outcome: NoticeOutcome): string =>
	outcome.status === "refused" ? `refused ${outcome.code}` : outcome.status;

async function finish(attempt: Attempt, rawBody: string): Promise<Step> {
	const known = await checkNotice(attempt.submissionId, attempt.requestSha256);
	// "stored" is finished by the same bytes as well: the CMS completes what is missing and nothing else.
	const sends = known.status === "missing" || known.status === "stored";
	const outcome = sends ? await sendNotice(attempt.submissionId, rawBody) : known;
	if (outcome.status === "accepted") {
		await settleAttempt(attempt, "server");
		return { done: true };
	}
	const last = describe(outcome);
	if (outcome.status === "conflict") return { done: false, last, held: "conflict" };
	if (known.status === "missing" && outcome.status === "refused" && FINAL_REFUSALS.has(outcome.code)) {
		return { done: false, last, held: "refused" };
	}
	return { done: false, last, held: null };
}

/** One attempt, if nobody else is on it. */
async function work(attempt: Attempt): Promise<"finished" | "waiting" | "held" | "skipped"> {
	const release = await leaseAttempt(attempt);
	if (!release) return "skipped";
	try {
		// The customer or another process may have finished it before the lease was taken.
		const current = (await openAttempts()).find((open) => open.submissionId === attempt.submissionId);
		if (!current?.attempt?.rawBody || !isDue(current, Date.now())) return "skipped";
		const step = await finish(current.attempt, current.attempt.rawBody);
		if (step.done) return "finished";
		// Finished by the customer while this was asking: nothing is left to count.
		if ((await readAttempt(attempt.browser, attempt.submissionId))?.rawBody == null) return "skipped";
		const tries = (current.progress?.tries ?? 0) + 1;
		const held = step.held ?? (tries >= MAX_TRIES ? "tries" : null);
		const now = Date.now();
		const pause = PAUSES[Math.min(tries, PAUSES.length) - 1]!;
		await writeProgress(attempt, { tries, lastAt: now, nextAt: now + pause, last: step.last, held });
		return held ? "held" : "waiting";
	} finally {
		await release();
	}
}

const isDue = ({ attempt, progress }: OpenAttempt, now: number): boolean =>
	attempt !== null &&
	attempt.createdAt <= now - IN_FLIGHT_MS &&
	!progress?.held &&
	(progress?.nextAt ?? 0) <= now;

interface WorkerState {
	running: boolean;
	startedAt: number | null;
	lastRunAt: number | null;
	failed: boolean;
}
// On `globalThis`, because the instrumentation that starts the work and the route that reports it are
// separate module graphs in one process.
const STATE = Symbol.for("maky.withdrawal.attempt-recovery");
const scope = globalThis as typeof globalThis & { [STATE]?: WorkerState };
const state = (scope[STATE] ??= { running: false, startedAt: null, lastRunAt: null, failed: false });

/** One pass over the store. One notice at a time: this is catching up, not a flood on a CMS that is back. */
export async function recoverAttempts(): Promise<void> {
	if (state.running) return;
	state.running = true;
	try {
		const counts = { finished: 0, waiting: 0, held: 0, skipped: 0 };
		for (const open of await openAttempts()) {
			if (!open.attempt || !isDue(open, Date.now())) continue;
			counts[await work(open.attempt)]++;
		}
		state.failed = false;
		if (counts.finished + counts.waiting + counts.held > 0) {
			console.log("[withdrawal] attempts-recovery", JSON.stringify(counts));
		}
	} catch {
		state.failed = true;
		console.error("[withdrawal] attempts-recovery-failed");
	} finally {
		state.lastRunAt = Date.now();
		state.running = false;
	}
}

/* ---- for the operator ---- */

/** Who has to act. A state without an owner is one nobody looks at. */
type Owner = "zákaznícka podpora" | "správca webu";

export interface AttemptReport {
	readonly measuredAt: string;
	/** `error`: the numbers are not known, which is not the same as zero. */
	readonly store: "ok" | "error" | "off";
	readonly worker: { readonly running: boolean; readonly lastRunAt: string | null; readonly failed: boolean };
	readonly counts: {
		/** Every open attempt, readable or not. */
		readonly open: number;
		/** Confirmed less than a minute ago; the first request may still be on its way. */
		readonly fresh: number;
		readonly old: number;
		/** Older than 30 days. They stay until somebody closes them. */
		readonly overdue: number;
		readonly held: number;
		readonly unreadable: number;
		/** Still sealed with `MAKY_FORMS_HMAC_SECRET_PREVIOUS`; that setting goes only at zero. */
		readonly previousKey: number;
	} | null;
	readonly oldestMinutes: number | null;
	readonly attention: readonly { readonly problem: string; readonly owner: Owner; readonly what: string }[];
	/** No content and nobody's name: the identity the CMS files the notice under, and what was tried. */
	readonly attempts: readonly {
		readonly submissionId: string;
		readonly confirmedAt: string | null;
		readonly readable: boolean;
		readonly tries: number;
		readonly last: string | null;
		readonly nextAt: string | null;
		readonly held: HoldReason | null;
	}[];
}

const iso = (time: number | null | undefined): string | null =>
	time === null || time === undefined ? null : new Date(time).toISOString();

/** Three missed rounds. */
const WORKER_SILENT_MS = 3 * MINUTE;

export async function attemptReport(now = Date.now()): Promise<AttemptReport> {
	const configured = withdrawalAttemptsDir() !== null;
	const open = configured ? await openAttempts().catch(() => null) : null;
	const store = !configured ? "off" : open ? "ok" : "error";
	const attention: AttemptReport["attention"][number][] = [];
	const worker = { running: state.startedAt !== null, lastRunAt: iso(state.lastRunAt), failed: state.failed };
	const base = { measuredAt: new Date(now).toISOString(), store, worker, attention } as const;

	if (store === "error") {
		attention.push({
			problem: "store-unreadable",
			owner: "správca webu",
			what: "Priečinok WITHDRAWAL_ATTEMPTS_DIR sa nedá prečítať. Počet nedokončených oznámení nie je známy.",
		});
	}
	if (!open) return { ...base, counts: null, oldestMinutes: null, attempts: [] };

	const times = open.flatMap(({ attempt }) => (attempt ? [attempt.createdAt] : []));
	const olderThan = (age: number) => times.filter((time) => time < now - age).length;
	const counts = {
		open: open.length,
		fresh: times.length - olderThan(IN_FLIGHT_MS),
		old: olderThan(OLD_MS),
		overdue: olderThan(UNSETTLED_KEPT_MS),
		held: open.filter(({ progress }) => progress?.held).length,
		unreadable: open.filter(({ attempt }) => !attempt).length,
		previousKey: open.filter(({ previousKey }) => previousKey).length,
	};
	if (counts.held > 0) {
		attention.push({
			problem: "held",
			owner: "zákaznícka podpora",
			what: "Web tieto oznámenia sám nedokončil. Podľa ich čísla ich nájdite v CMS, potom ich pustite znova alebo uzavrite.",
		});
	}
	if (counts.old > 0) {
		attention.push({
			problem: "old",
			owner: "správca webu",
			what: "Oznámenie čaká na CMS viac ako hodinu. Skontrolujte spojenie s CMS a jeho pripravenosť.",
		});
	}
	if (counts.unreadable > 0) {
		attention.push({
			problem: "unreadable",
			owner: "správca webu",
			what: "Súbor sa nedá otvoriť. Vráťte predošlý podpisový kľúč do MAKY_FORMS_HMAC_SECRET_PREVIOUS, súbor nemažte.",
		});
	}
	const heard = state.lastRunAt ?? state.startedAt;
	if (state.failed || heard === null || heard < now - WORKER_SILENT_MS) {
		attention.push({
			problem: "worker-silent",
			owner: "správca webu",
			what: "Dokončovanie na pozadí nebeží. Reštartujte proces webu a pozrite jeho log.",
		});
	}
	return {
		...base,
		counts,
		oldestMinutes: times.length > 0 ? Math.floor((now - Math.min(...times)) / MINUTE) : null,
		attempts: open.map(({ submissionId, attempt, progress }) => ({
			submissionId,
			confirmedAt: iso(attempt?.createdAt),
			readable: attempt !== null,
			tries: progress?.tries ?? 0,
			last: progress?.last ?? null,
			nextAt: progress?.held ? null : iso(progress?.nextAt),
			held: progress?.held ?? null,
		})),
	};
}

/**
 * What a person decided about an attempt the server gave up on.
 *
 *  - `retry`: the cause is gone, the server may go on with the same bytes;
 *  - `close`: the notice was dealt with in another way. Its content is deleted here for good.
 */
export async function decideAttempt(submissionId: string, decision: "retry" | "close"): Promise<boolean> {
	const found = (await openAttempts()).find((open) => open.submissionId === submissionId);
	if (!found?.attempt || !found.progress?.held) return false;
	const release = await leaseAttempt(found.attempt);
	if (!release) return false;
	try {
		await (decision === "retry" ? clearProgress(found.attempt) : settleAttempt(found.attempt));
	} finally {
		await release();
	}
	console.warn("[withdrawal] attempt-decided", JSON.stringify({ submissionId, decision }));
	return true;
}

async function sweep(): Promise<void> {
	try {
		await sweepSettled();
	} catch {
		console.error("[withdrawal] attempt-sweep-failed");
	}
	const { store, counts, oldestMinutes, attention } = await attemptReport();
	if (store === "error" || (counts && counts.open > counts.fresh)) {
		const problems = attention.map(({ problem }) => problem);
		console.error("[withdrawal] unsettled-attempts", JSON.stringify({ ...counts, oldestMinutes, problems }));
	}
}

/** Once at the start of the process, then every minute. Started by `instrumentation.ts`, never in a build. */
export function startAttemptRecovery(): void {
	if (state.startedAt !== null) return;
	state.startedAt = Date.now();
	void recoverAttempts().then(sweep);
	setInterval(() => void recoverAttempts(), MINUTE).unref();
	setInterval(() => void sweep(), HOUR).unref();
}
