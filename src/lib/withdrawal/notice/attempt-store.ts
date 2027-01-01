import "server-only";
import { createHash, randomUUID } from "crypto";
import { access, constants, mkdir, open, readdir, readFile, rename, rm, stat } from "fs/promises";
import { join } from "path";
import { withdrawalAttemptsDir } from "../contract";
import { seal, unsealWithAge } from "./sealed";

/**
 * Confirmed notices whose fate in the CMS is not settled yet.
 *
 * The exact bytes are on the disk BEFORE the first request leaves, so a timeout, a restart or a
 * closed laptop cannot turn "we do not know" into a second, different notice. One file per attempt,
 * sealed, readable by this server only. This is not a register of withdrawals: Payload is. As soon
 * as Payload acknowledges the notice the bytes are deleted and only their hash stays, so that a
 * reload can still show the original confirmation.
 *
 *   <browser>.<submissionId>.open       the confirmed notice, never rewritten
 *   <browser>.<submissionId>.progress   how often the server tried to finish it, without any content
 *   <browser>.<submissionId>.lease      who is trying right now, and until when
 *   <browser>.<submissionId>.settled    the CMS has it; the content is gone
 *
 * Owner: the storefront. An open attempt stays until the CMS has the notice or a person closes it;
 * nothing deletes one because of its age. A settled one stays 72 hours. Several processes may share
 * the directory, on one machine or on one file system.
 */
export interface Attempt {
	readonly submissionId: string;
	/** Hash of the browser's own key. Without the cookie that carries it the attempt cannot be opened. */
	readonly browser: string;
	/** Who was signed in when the notice was confirmed, `null` for nobody. */
	readonly user: string | null;
	readonly channel: string;
	readonly createdAt: number;
	readonly requestSha256: string;
	/** `null` once the CMS has acknowledged the notice. */
	readonly rawBody: string | null;
	readonly settledAt?: number;
	/** Finished by the server while the customer was away: they have not seen the confirmation here yet. */
	readonly unseen?: boolean;
}

/** What the server knows about its own tries. Kept apart from the notice, which must not change. */
export interface Progress {
	readonly tries: number;
	readonly lastAt: number;
	readonly nextAt: number;
	readonly last: string;
	/** Why the server stopped and a person has to look. `null` while it goes on by itself. */
	readonly held: HoldReason | null;
}
export type HoldReason = "conflict" | "refused" | "tries";

const HOUR = 60 * 60 * 1000;
/** How long the browser keeps its key, and after how long an open attempt is reported as overdue. */
export const UNSETTLED_KEPT_MS = 30 * 24 * HOUR;
export const SETTLED_KEPT_MS = 72 * HOUR;
/** An attempt younger than this may simply still be on its way. */
export const IN_FLIGHT_MS = 60 * 1000;

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const UUID_ONLY = new RegExp(`^${UUID}$`);
const FILE = new RegExp(`^([0-9a-f]{32})\\.(${UUID})\\.(open|settled|progress|lease)$`);

export const browserId = (key: string): string => createHash("sha256").update(key).digest("hex").slice(0, 32);

type Key = Pick<Attempt, "browser" | "submissionId">;
type Kind = "open" | "settled" | "progress" | "lease";
const fileName = (attempt: Key, kind: Kind) => `${attempt.browser}.${attempt.submissionId}.${kind}`;

function directory(): string {
	const configured = withdrawalAttemptsDir();
	if (!configured) throw new Error("WITHDRAWAL_ATTEMPTS_DIR is not set");
	return configured;
}
const pathOf = (attempt: Key, kind: Kind) => join(directory(), fileName(attempt, kind));

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;

/** Whether a confirmed notice could be stored right now. Asked before the customer confirms anything. */
export async function attemptStoreReady(): Promise<boolean> {
	try {
		const dir = directory();
		await mkdir(dir, { recursive: true, mode: 0o700 });
		await access(dir, constants.R_OK | constants.W_OK | constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

/** A name in the directory survives a power cut only once the directory itself is flushed. */
async function flushDirectory(): Promise<void> {
	const dir = await open(directory(), "r");
	try {
		await dir.sync();
	} finally {
		await dir.close();
	}
}

/** Written completely and flushed, or an error. `exclusive` makes the file system decide who was first. */
async function writeDurably(path: string, content: string, exclusive: boolean): Promise<void> {
	const file = await open(path, exclusive ? "wx" : "w", 0o600);
	try {
		await file.writeFile(content, "utf8");
		await file.sync();
	} finally {
		await file.close();
	}
	await flushDirectory();
}

/** The old content or the new one, never a part of either. */
async function replace(path: string, content: string): Promise<void> {
	const temporary = `${path}.${randomUUID()}.tmp`;
	try {
		await writeDurably(temporary, content, true);
		await rename(temporary, path);
	} catch (error) {
		await rm(temporary, { force: true }).catch(() => undefined);
		throw error;
	}
	await flushDirectory();
}

/**
 *  - `created`: on the disk, and this caller is the one who sends it;
 *  - `exists`: somebody else is or was sending it;
 *  - `failed`: nothing was kept, so nothing will ever be sent;
 *  - `unknown`: it could not be written properly and could not be taken back either.
 */
export type CreateResult = "created" | "exists" | "failed" | "unknown";

export async function createAttempt(attempt: Attempt): Promise<CreateResult> {
	const path = pathOf(attempt, "open");
	try {
		await mkdir(directory(), { recursive: true, mode: 0o700 });
		await writeDurably(path, seal("attempt", attempt), true);
	} catch (error) {
		if (codeOf(error) === "EEXIST") return "exists";
		return remove(path).then(
			() => "failed",
			() => "unknown",
		);
	}
	// Another confirmation may have been sent and settled since the caller looked.
	if (await exists(pathOf(attempt, "settled"))) {
		await remove(path);
		return "exists";
	}
	return "created";
}

const exists = (path: string): Promise<boolean> =>
	stat(path).then(
		() => true,
		(error: unknown) => {
			if (codeOf(error) === "ENOENT") return false;
			throw error;
		},
	);

async function remove(path: string): Promise<void> {
	await rm(path, { force: true });
	await flushDirectory();
}

type Read =
	| { readonly status: "ok"; readonly attempt: Attempt; readonly previousKey: boolean }
	| { readonly status: "missing" }
	/** There is a file and nobody can read what it says: another secret, a damaged or a swapped file. */
	| { readonly status: "unreadable" };

async function readFrom(name: string): Promise<Read> {
	let sealed: string;
	try {
		sealed = await readFile(join(directory(), name), "utf8");
	} catch (error) {
		if (codeOf(error) === "ENOENT") return { status: "missing" };
		throw error;
	}
	const opened = unsealWithAge("attempt", sealed);
	const attempt = opened?.value as Attempt | undefined;
	// The sealed content names itself, so a renamed or swapped file is not another attempt.
	if (!opened || !attempt || !name.startsWith(`${attempt.browser}.${attempt.submissionId}.`)) {
		console.error("[withdrawal] unreadable-attempt");
		return { status: "unreadable" };
	}
	return { status: "ok", attempt, previousKey: opened.previousKey };
}

/** The attempt of this browser with this name, whatever its state. */
export async function readAttempt(browser: string, submissionId: string): Promise<Attempt | null> {
	if (!UUID_ONLY.test(submissionId)) return null;
	for (const kind of ["settled", "open"] as const) {
		const read = await readFrom(fileName({ browser, submissionId }, kind));
		if (read.status === "ok") return read.attempt;
	}
	return null;
}

/** The CMS holds the notice: forget its content, keep what a reload needs to ask for it again. */
export async function settleAttempt(attempt: Attempt, by: "customer" | "server" = "customer"): Promise<void> {
	const settled: Attempt = { ...attempt, rawBody: null, settledAt: Date.now(), unseen: by === "server" };
	await replace(pathOf(attempt, "settled"), seal("attempt", settled));
	await rm(pathOf(attempt, "open"), { force: true });
	await rm(pathOf(attempt, "progress"), { force: true });
}

/**
 * Only for an attempt that is proven not to be stored anywhere. When this fails the attempt is still
 * there and would be sent later, so the customer must not be told that nothing was stored.
 */
export async function dropAttempt(attempt: Attempt): Promise<void> {
	await remove(pathOf(attempt, "open"));
}

/**
 * The newest attempt of this browser and this sign-in that the customer does not know the result of:
 * one still open, or one the server finished meanwhile. It lets somebody who closed the tab after "we
 * could not verify" find the notice again instead of writing a second one.
 */
export async function findUnsettledAttempt(
	browser: string,
	user: string | null,
	channel: string,
	now = Date.now(),
): Promise<Attempt | null> {
	let names: string[];
	try {
		names = await readdir(directory());
	} catch {
		return null;
	}
	let newest: Attempt | null = null;
	for (const name of names) {
		const kind = FILE.exec(name)?.[3];
		if ((kind !== "open" && kind !== "settled") || !name.startsWith(`${browser}.`)) continue;
		const read = await readFrom(name);
		if (read.status !== "ok") continue;
		const { attempt } = read;
		if (attempt.user !== user || attempt.channel !== channel) continue;
		if (kind === "settled" && !attempt.unseen) continue;
		if (attempt.createdAt > now - IN_FLIGHT_MS) continue;
		if (!newest || attempt.createdAt > newest.createdAt) newest = attempt;
	}
	return newest;
}

/* ---- what the server does by itself (recovery.ts) ---- */

export interface OpenAttempt {
	readonly submissionId: string;
	/** `null` when the file cannot be read. */
	readonly attempt: Attempt | null;
	readonly previousKey: boolean;
	readonly progress: Progress | null;
}

/** Every open attempt. Throws when the directory cannot be read: that is not the same as none. */
export async function openAttempts(): Promise<OpenAttempt[]> {
	const found: OpenAttempt[] = [];
	for (const name of await readdir(directory())) {
		const [, browser, submissionId, kind] = FILE.exec(name) ?? [];
		if (!browser || !submissionId || kind !== "open") continue;
		const read = await readFrom(name);
		// Settled or refused between the listing and now.
		if (read.status === "missing") continue;
		found.push({
			submissionId,
			attempt: read.status === "ok" ? read.attempt : null,
			previousKey: read.status === "ok" && read.previousKey,
			progress: await readProgress({ browser, submissionId }),
		});
	}
	return found;
}

async function readProgress(attempt: Key): Promise<Progress | null> {
	try {
		return JSON.parse(await readFile(pathOf(attempt, "progress"), "utf8")) as Progress;
	} catch (error) {
		if (codeOf(error) === "ENOENT" || error instanceof SyntaxError) return null;
		throw error;
	}
}

export const writeProgress = (attempt: Key, progress: Progress): Promise<void> =>
	replace(pathOf(attempt, "progress"), JSON.stringify(progress));

/** Start counting again, after a person looked. */
export const clearProgress = (attempt: Key): Promise<void> => remove(pathOf(attempt, "progress"));

/** Longer than a look-up and a send together can take. */
const LEASE_MS = 5 * 60 * 1000;

/**
 * The right to work on one attempt for a limited time, or `null` when another process has it.
 *
 * It saves work and does not carry the correctness: a worker that was stopped for longer than its
 * lease may wake up next to another one, and then both send the same bytes under the same identity,
 * which the CMS answers with one notice.
 */
export async function leaseAttempt(attempt: Key, now = Date.now()): Promise<(() => Promise<void>) | null> {
	const path = pathOf(attempt, "lease");
	const mine = JSON.stringify({ owner: randomUUID(), until: now + LEASE_MS });
	const take = async (): Promise<boolean> => {
		try {
			const file = await open(path, "wx", 0o600);
			await file.writeFile(mine, "utf8").finally(() => file.close());
			return true;
		} catch (error) {
			if (codeOf(error) === "EEXIST") return false;
			throw error;
		}
	};
	if (!(await take())) {
		const held = await readFile(path, "utf8").catch(() => "");
		if (leaseEnd(held, await stat(path).catch(() => null)) > now) return null;
		// Left behind by a process that stopped. Moving it away succeeds for one of those who saw it.
		const aside = `${path}.${randomUUID()}.tmp`;
		try {
			await rename(path, aside);
		} catch {
			return null;
		}
		const moved = await readFile(aside, "utf8").catch(() => "");
		await rm(aside, { force: true });
		if (moved !== held || !(await take())) return null;
	}
	return async () => {
		if ((await readFile(path, "utf8").catch(() => "")) === mine) await rm(path, { force: true });
	};
}

/** A lease that was cut off while it was written counts from the time of its file. */
function leaseEnd(held: string, file: { mtimeMs: number } | null): number {
	try {
		const { until } = JSON.parse(held) as { until?: unknown };
		if (typeof until === "number") return until;
	} catch {
		// Not finished by the process that started it.
	}
	return file ? file.mtimeMs + LEASE_MS : 0;
}

/** Delete what a settled attempt left behind once its time is over. Open attempts are never touched. */
export async function sweepSettled(now = Date.now()): Promise<void> {
	const names = await readdir(directory());
	const opened = new Set(names.filter((name) => name.endsWith(".open")).map((name) => name.slice(0, -5)));
	for (const name of names) {
		const kind = FILE.exec(name)?.[3];
		if (kind === "settled") {
			const read = await readFrom(name);
			const file =
				read.status === "unreadable" ? await stat(join(directory(), name)).catch(() => null) : null;
			const since =
				read.status === "ok" ? read.attempt.settledAt ?? read.attempt.createdAt : file?.mtimeMs ?? now;
			if (since < now - SETTLED_KEPT_MS) await rm(join(directory(), name), { force: true });
		} else if (kind === "progress" || kind === "lease" || name.endsWith(".tmp")) {
			const owner = name.split(".").slice(0, 2).join(".");
			const file = await stat(join(directory(), name)).catch(() => null);
			if (!opened.has(owner) && file && file.mtimeMs < now - HOUR) {
				await rm(join(directory(), name), { force: true });
			}
		}
	}
}
