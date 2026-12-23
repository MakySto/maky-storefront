import "server-only";
import { createHash } from "crypto";
import { access, constants, mkdir, open, readdir, readFile, rename, rm } from "fs/promises";
import { join } from "path";
import { withdrawalAttemptsDir } from "../contract";
import { seal, unseal } from "./sealed";

/**
 * Confirmed notices whose fate in the CMS is not settled yet.
 *
 * The exact bytes are on the disk BEFORE the first request leaves, so a timeout, a restart or a
 * closed laptop cannot turn "we do not know" into a second, different notice. One file per attempt,
 * sealed, readable by this server only. This is not a register of withdrawals: Payload is. As soon
 * as Payload acknowledges the notice the bytes are deleted and only their hash stays, so that a
 * reload can still show the original confirmation.
 *
 * Owner: the storefront. Kept 30 days while the result is unknown, 72 hours once it is known.
 * One storefront process, or several sharing this directory.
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
}

const HOUR = 60 * 60 * 1000;
export const UNSETTLED_KEPT_MS = 30 * 24 * HOUR;
export const SETTLED_KEPT_MS = 72 * HOUR;
/** An attempt younger than this may simply still be on its way. */
const IN_FLIGHT_MS = 60 * 1000;

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const UUID_ONLY = new RegExp(`^${UUID}$`);
const FILE = new RegExp(`^([0-9a-f]{32})\\.(${UUID})\\.(open|settled)$`);

export const browserId = (key: string): string => createHash("sha256").update(key).digest("hex").slice(0, 32);

type Kind = "open" | "settled";
const fileName = (attempt: Pick<Attempt, "browser" | "submissionId">, kind: Kind) =>
	`${attempt.browser}.${attempt.submissionId}.${kind}`;

function directory(): string {
	const configured = withdrawalAttemptsDir();
	if (!configured) throw new Error("WITHDRAWAL_ATTEMPTS_DIR is not set");
	return configured;
}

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

/** Written completely and flushed, or an error. `exclusive` makes the file system decide who was first. */
async function writeDurably(path: string, content: string, exclusive: boolean): Promise<void> {
	const file = await open(path, exclusive ? "wx" : "w", 0o600);
	try {
		await file.writeFile(content, "utf8");
		await file.sync();
	} finally {
		await file.close();
	}
	const dir = await open(directory(), "r");
	try {
		await dir.sync();
	} finally {
		await dir.close();
	}
}

/** False when this attempt already exists, which means that somebody else is or was sending it. */
export async function createAttempt(attempt: Attempt): Promise<boolean> {
	await mkdir(directory(), { recursive: true, mode: 0o700 });
	try {
		await writeDurably(join(directory(), fileName(attempt, "open")), seal("attempt", attempt), true);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
		throw error;
	}
	return true;
}

async function readFrom(name: string): Promise<Attempt | null> {
	let sealed: string;
	try {
		sealed = await readFile(join(directory(), name), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	const attempt = unseal("attempt", sealed) as Attempt | null;
	if (!attempt) {
		console.error("[withdrawal] unreadable-attempt");
		return null;
	}
	// The sealed content names itself, so a renamed or swapped file is not another attempt.
	return name.startsWith(`${attempt.browser}.${attempt.submissionId}.`) ? attempt : null;
}

/** The attempt of this browser with this name, whatever its state. */
export async function readAttempt(browser: string, submissionId: string): Promise<Attempt | null> {
	if (!UUID_ONLY.test(submissionId)) return null;
	const key = { browser, submissionId };
	return (await readFrom(fileName(key, "settled"))) ?? (await readFrom(fileName(key, "open")));
}

/** The CMS holds the notice: forget its content, keep what a reload needs to ask for it again. */
export async function settleAttempt(attempt: Attempt): Promise<void> {
	const target = join(directory(), fileName(attempt, "settled"));
	await writeDurably(`${target}.tmp`, seal("attempt", { ...attempt, rawBody: null }), false);
	await rename(`${target}.tmp`, target);
	await rm(join(directory(), fileName(attempt, "open")), { force: true });
}

/** Only for an attempt that is proven not to be stored anywhere. */
export async function dropAttempt(attempt: Attempt): Promise<void> {
	await rm(join(directory(), fileName(attempt, "open")), { force: true });
}

/**
 * The newest unsettled attempt of this browser and this sign-in. It lets a customer who closed the
 * tab after "we could not verify" find the notice again.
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
		if (FILE.exec(name)?.[3] !== "open" || !name.startsWith(`${browser}.`)) continue;
		const attempt = await readFrom(name);
		if (!attempt || attempt.user !== user || attempt.channel !== channel) continue;
		if (attempt.createdAt > now - IN_FLIGHT_MS) continue;
		if (!newest || attempt.createdAt > newest.createdAt) newest = attempt;
	}
	return newest;
}

/**
 * Delete what is past its time and say how many confirmed notices still have no known result. The
 * count is what an operator is alerted on; the content of the notices is never logged.
 */
export async function sweepAttempts(now = Date.now()): Promise<{ unsettled: number; oldestMinutes: number }> {
	let unsettled = 0;
	let oldest = now;
	for (const name of await readdir(directory())) {
		const kind = FILE.exec(name)?.[3];
		if (!kind) continue;
		const attempt = await readFrom(name);
		if (!attempt) continue;
		if (attempt.createdAt < now - (kind === "open" ? UNSETTLED_KEPT_MS : SETTLED_KEPT_MS)) {
			await rm(join(directory(), name), { force: true });
			if (kind === "open") console.error("[withdrawal] unsettled-attempt-expired");
			continue;
		}
		if (kind === "open" && attempt.createdAt < now - IN_FLIGHT_MS) {
			unsettled++;
			oldest = Math.min(oldest, attempt.createdAt);
		}
	}
	const oldestMinutes = Math.floor((now - oldest) / 60_000);
	if (unsettled > 0) {
		console.error("[withdrawal] unsettled-attempts", JSON.stringify({ unsettled, oldestMinutes }));
	}
	return { unsettled, oldestMinutes };
}

/** Once at the start of the process and then every hour. Started by `instrumentation.ts`. */
export function startAttemptSweep(): void {
	const sweep = () => void sweepAttempts().catch(() => console.error("[withdrawal] attempt-sweep-failed"));
	sweep();
	setInterval(sweep, HOUR).unref();
}
