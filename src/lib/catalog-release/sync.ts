import "server-only";

import { createHash, randomUUID } from "node:crypto";

import { runDetached } from "@/lib/async/detached";
import { type CatalogContentSnapshot, parseContentSnapshot } from "@/lib/catalog-content/contract";
import { catalogLanguageForMarket } from "@/lib/catalog-content/language";
import type { CatalogContentLoad } from "@/lib/catalog-content/snapshot";
import type { FitmentDataset } from "@/lib/fitment/contract";
import { transportChecksum } from "@/lib/fitment/dataset-hash";
import { expectedSaleorInstance } from "@/lib/fitment/saleor-instance";
import { validateFitmentDataset } from "@/lib/fitment/validate";
import { activateTyreLists, resetTyreListsToBuild } from "@/lib/tyre-size/active-lists";
import {
	type VehicleMediaEntry,
	type VehicleMediaList,
	parseVehicleMedia,
	takeVehicleMedia,
	vehicleMediaRefusal,
	withRevocations,
} from "@/lib/vehicle-media/contract";
import { vehicleMediaEnabled } from "@/lib/vehicle-media/setting";

import { type CacheDocument, filesOf, loadFile, prune, readActive, storeFile, writeActive } from "./cache";
import { type ReleaseConfig, type ReleaseSetting, describePointer, releaseSetting } from "./config";
import {
	type ContentEntry,
	type FitmentEntry,
	MANIFEST_MAX_BYTES,
	ReleaseFailure,
	type ReleaseFault,
	type ReleaseManifest,
	type TyreFileEntry,
	type TyreSizesEntry,
	fileUrl,
	parseManifest,
} from "./manifest";

/**
 * The storefront's half of the CFM release contract: follow the manifest, verify, activate, report.
 *
 * Contract: `backend/docs/contracts/MAKY_RELEASE_MANIFEST_CONTRACT.md` in CarFitManager-4. What follows
 * is how this process keeps its promises, in the order the contract states them.
 *
 * ## What it does, and what it never does
 *
 * A background loop (`startReleaseSync`, called from `register()`) asks the pointer for the current
 * manifest at boot and every ~30 s after, conditionally, so an unchanged pointer costs a 304. For each
 * target the manifest names it downloads the file, verifies it — size, SHA-256, JSON, contract, language,
 * page count — and only then swaps it in. A render never waits for any of this: it reads whatever slot is
 * active, in memory, and a failed download changes nothing it can see.
 *
 *   - ACTIVATION IS PER TARGET. A German file that fails verification leaves Germany on what it already
 *     served and does not hold Austria, Slovakia or the fitment dataset back.
 *   - IDENTICAL BYTES ARE FETCHED, VERIFIED AND PARSED ONCE. DE and AT usually point at one file and then
 *     share one parsed snapshot (~16 MB). They are still two targets with two statuses: this process
 *     adopting DE says nothing about AT.
 *   - STALE-IF-ERROR, IN BOTH DIRECTIONS. A failed refresh keeps the verified slot. And once a market has
 *     had a verified slot it never falls back to `MAKY_CATALOG_CONTENT_*`, which may be older than what
 *     the page already shows. Those settings answer for a market only until its first verified file.
 *   - CONTENT AND FITMENT ARE INDEPENDENT. They are joined on `vehicleId` at render time; neither waits
 *     for the other and neither's failure touches the other.
 *   - THE TYRE-SIZE LIST AND ITS MODEL FAMILIES ARE ONE PAIR (manifest 1.1.0, `tyreSizes`). Both files are
 *     downloaded and verified, and then the pair goes through the same gate the build's own copy passes
 *     (`activateTyreLists`): both seals are their content's, the ids are equal, every code has a family. The
 *     two are swapped in one step or not at all. Until a manifest names a pair the process serves the copy
 *     it was built with, and a pair that fails changes nothing: a size switched off in CFM leaves the shop
 *     when the pair without it verifies, with no deploy.
 *   - THE APPROVED VEHICLE PICTURES ARE ONE LIST (manifest 1.2.0, `vehicleMedia`), followed only while
 *     `MAKY_VEHICLE_MEDIA` is on. It is looked at first in a pass, with the pointer's own time limit, because the
 *     news it brings can be a picture somebody withdrew. It never moves to a lower release and never forgets a
 *     withdrawal, and nothing that is wrong with it touches the catalogue.
 *   - A RESTART MAY BEGIN FROM THE LAST VERIFIED RELEASE (opt-in, `MAKY_RELEASE_CACHE_DIR`, see `cache.ts`).
 *     The first pass restores it from disk, through the same checks a download gets and before the network
 *     is asked anything. Without it, a restart forgets and the older settings answer until the first pass has
 *     downloaded again.
 *
 * Nothing here is shared with a request but the slots, and nothing here reads a clock a render could see:
 * the loop runs detached from any render (`runDetached`), and timestamps come from `performance`, for the
 * reason `expiring-memo.ts` explains at length.
 *
 * State is on `globalThis`. The page bundles, the route handlers and the instrumentation bundle are
 * separate module graphs, and all of them must find the same slots and the same `bootId`.
 */

const STATE = Symbol.for("maky.catalog-release.state.v1");

/** Hard ceiling on retries after a failure. Long enough not to hammer CFM, short enough to recover. */
const MAX_BACKOFF_MS = 300_000;
const BASE_BACKOFF_MS = 30_000;
const MAX_REDIRECTS = 3;

type Check = { at: number; outcome: "new" | "unchanged" | "failed"; reason: string | null };

type ContentSlot = {
	readonly entry: ContentEntry;
	readonly load: CatalogContentLoad & { readonly snapshot: CatalogContentSnapshot };
	readonly activatedAt: number;
};

type TargetState = {
	/** The last file that verified. Never cleared by a failure. */
	active: ContentSlot | null;
	/** What the current manifest wants. */
	desired: ContentEntry | null;
	fault: ReleaseFault | null;
	failures: number;
	/** Wall-clock ms before which a failed target is not tried again. */
	retryAt: number;
};

type FitmentSlot = {
	readonly entry: FitmentEntry;
	readonly dataset: FitmentDataset;
	readonly bytes: number;
	readonly loadMs: number;
	readonly activatedAt: number;
};

type FitmentState = {
	active: FitmentSlot | null;
	desired: FitmentEntry | null;
	fault: ReleaseFault | null;
	failures: number;
	retryAt: number;
};

type TyreSizesSlot = {
	readonly entry: TyreSizesEntry;
	readonly activatedAt: number;
};

type TyreSizesState = {
	/** The pair this process activated from a manifest or from the cache. `null`: the build's own copy answers. */
	active: TyreSizesSlot | null;
	desired: TyreSizesEntry | null;
	fault: ReleaseFault | null;
	failures: number;
	retryAt: number;
};

type VehicleMediaState = {
	/** The last list that verified, with every withdrawal this process has seen. */
	active: { readonly list: VehicleMediaList; readonly activatedAt: number } | null;
	desired: VehicleMediaEntry | null;
	fault: ReleaseFault | null;
	failures: number;
	retryAt: number;
};

type ManifestState = {
	held: { readonly manifest: ReleaseManifest; readonly sha256: string } | null;
	etag: string | null;
	lastModified: string | null;
	checkedAt: number | null;
	outcome: "new" | "unchanged" | "failed" | null;
	fault: ReleaseFault | null;
	failures: number;
};

/** What is kept on disk for the next boot (`cache.ts`), as far as this process knows. */
type CacheState = {
	/** The first pass of a boot restores from disk, once. */
	restored: boolean;
	/** Files this process wrote, or restored and verified: the only ones a recorded set may name. */
	readonly stored: Set<string>;
	/** What is in use changed after it was last recorded. */
	dirty: boolean;
};

type ReleaseState = {
	readonly bootId: string;
	readonly startedAt: number;
	readonly manifest: ManifestState;
	readonly targets: Map<string, TargetState>;
	readonly fitment: FitmentState;
	readonly tyreSizes: TyreSizesState;
	readonly vehicleMedia: VehicleMediaState;
	readonly cache: CacheState;
	timer: ReturnType<typeof setTimeout> | null;
	running: Promise<void> | null;
	started: boolean;
	/** The last line logged per subject, so a persistent failure is one line and not one per poll. */
	readonly logged: Map<string, string>;
};

type WithState = typeof globalThis & { [STATE]?: ReleaseState };

function shared(): ReleaseState {
	const scope = globalThis as WithState;
	return (scope[STATE] ??= {
		bootId: randomUUID(),
		startedAt: wallClockMs(),
		manifest: {
			held: null,
			etag: null,
			lastModified: null,
			checkedAt: null,
			outcome: null,
			fault: null,
			failures: 0,
		},
		targets: new Map(),
		fitment: { active: null, desired: null, fault: null, failures: 0, retryAt: 0 },
		tyreSizes: { active: null, desired: null, fault: null, failures: 0, retryAt: 0 },
		vehicleMedia: { active: null, desired: null, fault: null, failures: 0, retryAt: 0 },
		cache: { restored: false, stored: new Set(), dirty: false },
		timer: null,
		running: null,
		started: false,
		logged: new Map(),
	});
}

/** Exported for tests only — a process-wide state cannot be observed or reset any other way. */
export function __resetReleaseState(): void {
	const scope = globalThis as WithState;
	if (scope[STATE]?.timer) clearTimeout(scope[STATE].timer);
	delete scope[STATE];
	// The pair a release put in place belongs to the state that put it there.
	resetTyreListsToBuild();
}

/** Exported for tests only: resolves when the pass in flight, if any, has settled. */
export async function __settleReleaseSync(): Promise<void> {
	await (globalThis as WithState)[STATE]?.running;
}

const systemClock = (): number => Math.round(performance.timeOrigin + performance.now());
let clock = systemClock;

/** Exported for tests only: a retry that waits half a minute cannot be observed on a real clock. */
export function __setReleaseClock(next: (() => number) | null): void {
	clock = next ?? systemClock;
}

/**
 * Wall-clock milliseconds, read without `Date`. See `provider.ts` for why a clock read on a path a
 * render can reach is a 500 under `cacheComponents`; here it is also the status document's timestamp.
 */
function wallClockMs(): number {
	return clock();
}

function describe(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.slice(0, 300);
}

/** Once per distinct message per subject: a broken upstream is one line, not one line per poll. */
function logOnce(
	state: ReleaseState,
	subject: string,
	message: string,
	level: "log" | "warn" | "error",
): void {
	if (state.logged.get(subject) === message) return;
	state.logged.set(subject, message);
	console[level](`[release] ${message}`);
}

function backoff(failures: number): number {
	return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, failures - 1));
}

// ── transport ────────────────────────────────────────────────────────────────

/**
 * One GET that never leaves its origin.
 *
 * Redirects are followed by hand, and only to the same https origin: a pointer or a file that answers
 * with a redirect to somewhere else is refused, not followed, because the whole point of the configured
 * address is that bytes come from there and from nowhere else.
 */
async function fetchSameOrigin(
	url: string,
	headers: Record<string, string>,
	timeoutMs: number,
): Promise<Response> {
	const origin = new URL(url).origin;
	let current = url;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const response = await fetch(current, {
			headers,
			redirect: "manual",
			// Explicit, so a prerender cannot hand this fetch a promise that never settles; see `snapshot.ts`.
			cache: "no-store",
			signal: AbortSignal.timeout(timeoutMs),
		});
		const redirected = response.status >= 300 && response.status < 400 && response.status !== 304;
		const location = redirected ? response.headers.get("location") : null;
		if (!location) return response;
		const next = new URL(location, current);
		if (next.protocol !== "https:" || next.origin !== origin) {
			throw new ReleaseFailure("manifest_origin", `redirected to ${next.origin}, which is not ${origin}`);
		}
		current = next.toString();
	}
	throw new ReleaseFailure("file_unreachable", `more than ${MAX_REDIRECTS} redirects`);
}

/**
 * The body, read with a ceiling. A response larger than it is cut off as soon as it is known to be too
 * large: a wrong or hostile `Content-Length` must not be able to take the process's memory.
 */
async function readBody(response: Response, limit: number, tooLarge: ReleaseFault): Promise<Uint8Array> {
	const declared = Number(response.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > limit) {
		await response.body?.cancel();
		throw new ReleaseFailure(tooLarge.code, tooLarge.message);
	}
	if (!response.body) {
		const whole = new Uint8Array(await response.arrayBuffer());
		if (whole.byteLength > limit) throw new ReleaseFailure(tooLarge.code, tooLarge.message);
		return whole;
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > limit) {
			await reader.cancel();
			throw new ReleaseFailure(tooLarge.code, tooLarge.message);
		}
		chunks.push(value);
	}
	const out = new Uint8Array(total);
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.byteLength;
	}
	return out;
}

/**
 * A file of exactly `expected` bytes from `url`, or the contract code that says why not. Exported for the vehicle
 * pictures (`vehicle-media/files.ts`), which are read from the same origin under the same limits.
 */
export async function downloadFile(
	url: string,
	expected: number,
	timeoutMs: number,
	accept = "application/json",
): Promise<Uint8Array> {
	let response: Response;
	try {
		response = await fetchSameOrigin(url, { accept }, timeoutMs);
	} catch (error) {
		if (error instanceof ReleaseFailure) throw error;
		throw new ReleaseFailure("file_unreachable", describe(error));
	}
	if (!response.ok) {
		await response.body?.cancel();
		throw new ReleaseFailure("file_unreachable", `HTTP ${response.status}`);
	}
	let bytes: Uint8Array;
	try {
		bytes = await readBody(response, expected, {
			code: "file_size_mismatch",
			message: `the file is larger than the ${expected} bytes the manifest declares`,
		});
	} catch (error) {
		if (error instanceof ReleaseFailure) throw error;
		throw new ReleaseFailure("file_unreachable", describe(error));
	}
	if (bytes.byteLength !== expected) {
		throw new ReleaseFailure(
			"file_size_mismatch",
			`the file is ${bytes.byteLength} bytes, the manifest declares ${expected}`,
		);
	}
	return bytes;
}

// ── verification ─────────────────────────────────────────────────────────────

/** Bytes → a snapshot that is, on every point the contract names, the file the manifest described. */
function verifyContent(bytes: Uint8Array, entry: ContentEntry): CatalogContentSnapshot {
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	if (sha256 !== entry.sha256) {
		throw new ReleaseFailure(
			"file_hash_mismatch",
			`${entry.file}: sha256 ${sha256.slice(0, 12)}… but the manifest says ${entry.sha256.slice(0, 12)}…`,
		);
	}
	let snapshot: CatalogContentSnapshot;
	try {
		snapshot = parseContentSnapshot(JSON.parse(new TextDecoder().decode(bytes)));
	} catch (error) {
		throw new ReleaseFailure("file_invalid", `${entry.file}: ${describe(error)}`);
	}
	return snapshot;
}

/** What is wrong with giving this snapshot to this one target, if anything. Checked per target, not per file. */
function entryProblem(entry: ContentEntry, snapshot: CatalogContentSnapshot): ReleaseFault | null {
	if (snapshot.language !== entry.language) {
		return {
			code: "file_language_mismatch",
			message: `${entry.file} is ${JSON.stringify(snapshot.language)}, the manifest says ${JSON.stringify(
				entry.language,
			)}`,
		};
	}
	const read = catalogLanguageForMarket(entry.market);
	if (read !== entry.language) {
		return {
			code: "file_language_mismatch",
			message: `the manifest gives ${entry.market} ${JSON.stringify(
				entry.language,
			)}, but this storefront reads ${JSON.stringify(read)} there`,
		};
	}
	if (entry.pages !== null && entry.pages !== snapshot.pages.length) {
		return {
			code: "file_invalid",
			message: `${entry.file} holds ${snapshot.pages.length} pages, the manifest says ${entry.pages}`,
		};
	}
	return null;
}

// ── the manifest ─────────────────────────────────────────────────────────────

function target(state: ReleaseState, market: string): TargetState {
	let found = state.targets.get(market);
	if (!found) {
		found = { active: null, desired: null, fault: null, failures: 0, retryAt: 0 };
		state.targets.set(market, found);
	}
	return found;
}

function failManifest(state: ReleaseState, fault: ReleaseFault): void {
	const m = state.manifest;
	m.checkedAt = wallClockMs();
	m.outcome = "failed";
	m.fault = fault;
	m.failures += 1;
	logOnce(
		state,
		"manifest",
		`manifest refused (${fault.code}): ${fault.message}; keeping what is active`,
		"error",
	);
}

/** The same pair: the same two files under the same release number. */
function sameTyrePair(a: TyreSizesEntry, b: TyreSizesEntry): boolean {
	return (
		a.release === b.release && a.index.sha256 === b.index.sha256 && a.families.sha256 === b.families.sha256
	);
}

/**
 * What the manifest now says about the tyre-size pair.
 *
 * A manifest that names none leaves the pair being served where it is, as a market that left the manifest
 * keeps its content: CFM takes a size away by publishing the pair without it, never by a missing section. A
 * section this build cannot read is reported and equally changes nothing.
 */
function applyTyreSizes(state: ReleaseState, manifest: ReleaseManifest): void {
	const tyres = state.tyreSizes;
	if (manifest.tyreSizesFault) {
		tyres.desired = null;
		tyres.fault = manifest.tyreSizesFault;
		logOnce(
			state,
			"tyre-sizes",
			`tyre sizes: ${manifest.tyreSizesFault.code}: ${manifest.tyreSizesFault.message}; keeping what is served`,
			"error",
		);
		return;
	}
	const wanted = manifest.tyreSizes;
	if (wanted === null) {
		tyres.desired = null;
		tyres.fault = null;
		return;
	}
	if (!tyres.desired || !sameTyrePair(tyres.desired, wanted)) {
		tyres.failures = 0;
		tyres.retryAt = 0;
		tyres.fault = null;
	}
	tyres.desired = wanted;
}

/**
 * What the manifest now says about the vehicle pictures. As with the tyre sizes, a manifest that names no list or
 * one this build cannot read leaves what is served: CFM takes a picture away by a list that withdraws it.
 */
function applyVehicleMedia(state: ReleaseState, manifest: ReleaseManifest): void {
	if (!vehicleMediaEnabled()) return;
	const media = state.vehicleMedia;
	const wanted = manifest.vehicleMedia;
	const refused = wanted && vehicleMediaRefusal(media.active?.list.entry ?? null, wanted);
	const fault: ReleaseFault | null = refused
		? { code: "vehicle_media_invalid", message: refused }
		: manifest.vehicleMediaFault;
	if (fault) {
		media.desired = null;
		media.fault = fault;
		logOnce(state, "vehicle-media", `vehicle media: ${fault.message}; keeping what is served`, "error");
		return;
	}
	if (media.desired?.sha256 !== wanted?.sha256 || media.desired?.release !== wanted?.release) {
		media.failures = 0;
		media.retryAt = 0;
	}
	media.fault = null;
	media.desired = wanted;
	// The same list, perhaps served from another address since this process took it.
	if (media.active && wanted?.release === media.active.list.entry.release)
		media.active = { ...media.active, list: { ...media.active.list, entry: wanted } };
}

/** What the manifest now wants: new work for every target whose file changed, nothing for the rest. */
function applyManifest(state: ReleaseState, manifest: ReleaseManifest): void {
	const named = new Set(Object.keys(manifest.content));
	for (const [market, entry] of Object.entries(manifest.content)) {
		const slot = target(state, market);
		if (catalogLanguageForMarket(market) === null) {
			slot.desired = entry;
			slot.fault = { code: "target_unknown", message: `market ${market} is not served by this storefront` };
			slot.retryAt = Number.POSITIVE_INFINITY;
			continue;
		}
		if (slot.desired?.sha256 !== entry.sha256 || slot.fault?.code === "target_unknown") {
			slot.failures = 0;
			slot.retryAt = 0;
			slot.fault = null;
		}
		slot.desired = entry;
		// Same bytes under a new release number: nothing to fetch, but the status must say which release it is.
		if (
			slot.active &&
			slot.active.entry.sha256 === entry.sha256 &&
			slot.active.entry.release !== entry.release
		) {
			slot.active = { ...slot.active, entry };
			state.cache.dirty = true;
		}
	}
	// A market that left the manifest keeps what it serves. Taking live content away is a withdrawal, which
	// CFM sends as a new file, never as a missing line.
	for (const [market, slot] of state.targets) {
		if (named.has(market)) continue;
		slot.desired = null;
		slot.fault = null;
	}

	applyTyreSizes(state, manifest);
	applyVehicleMedia(state, manifest);

	const fitment = state.fitment;
	const wanted = manifest.fitment;
	if (wanted === null) {
		fitment.desired = null;
		fitment.fault = null;
		return;
	}
	if (fitment.desired?.sha256 !== wanted.sha256) {
		fitment.failures = 0;
		fitment.retryAt = 0;
		fitment.fault = null;
	}
	fitment.desired = wanted;
	if (
		fitment.active &&
		fitment.active.entry.sha256 === wanted.sha256 &&
		fitment.active.entry.release !== wanted.release
	) {
		fitment.active = { ...fitment.active, entry: wanted };
		state.cache.dirty = true;
	}
}

async function checkManifest(state: ReleaseState, config: ReleaseConfig): Promise<void> {
	const m = state.manifest;
	const headers: Record<string, string> = { accept: "application/json" };
	// Asked conditionally only while a manifest is held: "not modified" is an answer only if there is
	// something it refers to.
	if (m.held && m.etag) headers["if-none-match"] = m.etag;
	if (m.held && m.lastModified) headers["if-modified-since"] = m.lastModified;

	let response: Response;
	try {
		response = await fetchSameOrigin(config.manifestUrl, headers, config.manifestTimeoutMs);
	} catch (error) {
		return failManifest(
			state,
			error instanceof ReleaseFailure
				? error.fault
				: { code: "manifest_unreachable", message: describe(error) },
		);
	}

	if (response.status === 304 && m.held) {
		m.checkedAt = wallClockMs();
		m.outcome = "unchanged";
		m.fault = null;
		m.failures = 0;
		return;
	}
	if (!response.ok) {
		await response.body?.cancel();
		return failManifest(state, { code: "manifest_unreachable", message: `HTTP ${response.status}` });
	}

	let bytes: Uint8Array;
	try {
		bytes = await readBody(response, MANIFEST_MAX_BYTES, {
			code: "manifest_invalid",
			message: `the pointer is larger than ${MANIFEST_MAX_BYTES} bytes`,
		});
	} catch (error) {
		return failManifest(
			state,
			error instanceof ReleaseFailure
				? error.fault
				: { code: "manifest_unreachable", message: describe(error) },
		);
	}

	const parsed = parseManifest(bytes, config.manifestUrl);
	if (!parsed.ok) return failManifest(state, parsed.fault);

	const incoming = parsed.manifest;
	const held = m.held;
	if (held) {
		if (incoming.manifestVersion < held.manifest.manifestVersion) {
			return failManifest(state, {
				code: "manifest_downgrade",
				message: `manifest v${incoming.manifestVersion} is older than the v${held.manifest.manifestVersion} this process holds`,
			});
		}
		if (
			incoming.manifestVersion === held.manifest.manifestVersion &&
			incoming.selfSha256 !== held.manifest.selfSha256
		) {
			return failManifest(state, {
				code: "manifest_conflict",
				message: `two different manifests claim version ${incoming.manifestVersion}`,
			});
		}
	}

	m.etag = response.headers.get("etag") ?? m.etag;
	m.lastModified = response.headers.get("last-modified") ?? m.lastModified;
	m.checkedAt = wallClockMs();
	m.fault = null;
	m.failures = 0;
	if (held && incoming.manifestVersion === held.manifest.manifestVersion) {
		m.outcome = "unchanged";
		return;
	}
	m.held = { manifest: incoming, sha256: parsed.sha256 };
	m.outcome = "new";
	state.logged.delete("manifest");
	console.log(
		`[release] manifest v${incoming.manifestVersion} taken (${
			Object.keys(incoming.content).length
		} targets, ` + `fitment ${incoming.fitment ? incoming.fitment.datasetVersion : "none"})`,
	);
	applyManifest(state, incoming);
}

// ── the files ────────────────────────────────────────────────────────────────

function failTarget(state: ReleaseState, market: string, slot: TargetState, fault: ReleaseFault): void {
	slot.fault = fault;
	slot.failures += 1;
	slot.retryAt = wallClockMs() + backoff(slot.failures);
	const keeping = slot.active ? `keeping release ${slot.active.entry.release}` : "nothing active yet";
	logOnce(state, `target:${market}`, `${market}: ${fault.code}: ${fault.message}; ${keeping}`, "error");
}

/** A verified snapshot, in use by one target: what a download and a restore from disk both end in. */
function contentSlot(entry: ContentEntry, snapshot: CatalogContentSnapshot): ContentSlot {
	return {
		entry,
		activatedAt: wallClockMs(),
		load: {
			snapshot,
			status: {
				mode: "release",
				unavailableReason: null,
				language: snapshot.language,
				generatedAt: snapshot.generatedAt,
				pageCount: snapshot.pages.length,
				sha256: entry.sha256,
			},
		},
	};
}

/** A verified snapshot some other target already holds for these exact bytes, if any. */
function alreadyVerified(state: ReleaseState, sha256: string): CatalogContentSnapshot | null {
	for (const slot of state.targets.values()) {
		if (slot.active?.entry.sha256 === sha256) return slot.active.load.snapshot;
	}
	return null;
}

/** One file, however many targets point at it: fetched once, verified once, parsed once. */
async function activateContent(state: ReleaseState, config: ReleaseConfig, markets: string[]): Promise<void> {
	const manifest = state.manifest.held?.manifest;
	const first = state.targets.get(markets[0])?.desired;
	if (!manifest || !first) return;

	let snapshot = alreadyVerified(state, first.sha256);
	// The verified bytes, when this call is the one that fetched them, so that they can be kept for the next boot.
	let downloaded: Uint8Array | null = null;
	if (!snapshot) {
		try {
			const bytes = await downloadFile(fileUrl(manifest.base, first.file), first.bytes, config.fileTimeoutMs);
			snapshot = verifyContent(bytes, first);
			downloaded = bytes;
		} catch (error) {
			const fault =
				error instanceof ReleaseFailure
					? error.fault
					: { code: "file_unreachable" as const, message: describe(error) };
			for (const market of markets) failTarget(state, market, target(state, market), fault);
			return;
		}
	}

	const taken: string[] = [];
	for (const market of markets) {
		const slot = target(state, market);
		const entry = slot.desired;
		// The manifest can have moved on while the file was downloading; a newer pass owns that.
		if (!entry || entry.sha256 !== first.sha256) continue;
		const problem = entryProblem(entry, snapshot);
		if (problem) {
			failTarget(state, market, slot, problem);
			continue;
		}
		slot.active = contentSlot(entry, snapshot);
		slot.fault = null;
		slot.failures = 0;
		slot.retryAt = 0;
		state.logged.delete(`target:${market}`);
		taken.push(`${market}@${entry.release}`);
	}
	if (taken.length > 0) {
		console.log(
			`[release] content ${taken.join(",")} active: ${first.file} (${
				first.bytes
			} B, sha256 ${first.sha256.slice(0, 12)}…)`,
		);
		state.cache.dirty = true;
		if (downloaded) await remember(state, config, first.file, downloaded);
	}
}

/** Bytes → the dataset the manifest described, or the contract code that says why they are not. */
function verifyFitment(bytes: Uint8Array, entry: FitmentEntry): FitmentDataset {
	const sha256 = transportChecksum(bytes);
	if (sha256 !== entry.sha256) {
		throw new ReleaseFailure(
			"file_hash_mismatch",
			`${entry.file}: sha256 ${sha256.slice(0, 12)}… but the manifest says ${entry.sha256.slice(0, 12)}…`,
		);
	}
	// The exact bytes as text: the semantic hash is only reproducible against CFM's Python when every
	// number is re-emitted from its source token (`dataset-hash.ts`).
	const text = new TextDecoder().decode(bytes);
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		throw new ReleaseFailure("fitment_invalid", `${entry.file} is not JSON`);
	}
	const validation = validateFitmentDataset(body, {
		expectedSaleorInstance: expectedSaleorInstance(),
		rawText: text,
	});
	if (!validation.ok) {
		throw new ReleaseFailure(
			"fitment_invalid",
			`${entry.file}: ${validation.errors[0] ?? "failed validation"}`,
		);
	}
	const dataset = validation.dataset;
	// `validateFitmentDataset` recomputed the hash and found it equal to the one in the file. It still has
	// to be the one in the MANIFEST: a perfectly valid dataset that is not the approved one is not the
	// delivery.
	if (dataset.datasetHash !== entry.datasetHash) {
		throw new ReleaseFailure(
			"fitment_hash_mismatch",
			`recomputed datasetHash ${dataset.datasetHash.slice(
				0,
				12,
			)}… but the manifest says ${entry.datasetHash.slice(0, 12)}…`,
		);
	}
	if (dataset.datasetVersion !== entry.datasetVersion || dataset.schemaVersion !== entry.schemaVersion) {
		throw new ReleaseFailure(
			"fitment_invalid",
			`the dataset is ${dataset.datasetVersion} (${dataset.schemaVersion}), the manifest says ${entry.datasetVersion} (${entry.schemaVersion})`,
		);
	}
	if (validation.warnings.length > 0)
		console.warn("[release] fitment payload warnings:", validation.warnings);
	return dataset;
}

async function activateFitment(state: ReleaseState, config: ReleaseConfig): Promise<void> {
	const f = state.fitment;
	const entry = f.desired;
	const manifest = state.manifest.held?.manifest;
	if (!entry || !manifest || f.active?.entry.sha256 === entry.sha256 || f.retryAt > wallClockMs()) return;

	const started = performance.now();
	try {
		const bytes = await downloadFile(fileUrl(manifest.base, entry.file), entry.bytes, config.fileTimeoutMs);
		const dataset = verifyFitment(bytes, entry);
		const ms = Math.round(performance.now() - started);
		f.active = { entry, dataset, bytes: bytes.byteLength, loadMs: ms, activatedAt: wallClockMs() };
		f.fault = null;
		f.failures = 0;
		f.retryAt = 0;
		state.logged.delete("fitment");
		console.log(
			`[release] fitment active: ${dataset.datasetVersion} ${dataset.datasetHash} (${bytes.byteLength} B, ${ms} ms)`,
		);
		state.cache.dirty = true;
		// Never throws: a cache that cannot be written must not turn a verified dataset into a failed one.
		await remember(state, config, entry.file, bytes);
	} catch (error) {
		const fault =
			error instanceof ReleaseFailure
				? error.fault
				: { code: "file_unreachable" as const, message: describe(error) };
		f.fault = fault;
		f.failures += 1;
		f.retryAt = wallClockMs() + backoff(f.failures);
		const keeping = f.active ? `keeping ${f.active.dataset.datasetVersion}` : "nothing active yet";
		logOnce(state, "fitment", `fitment: ${fault.code}: ${fault.message}; ${keeping}`, "error");
	}
}

/** Bytes → the document the manifest described: these exact bytes, this schema, this seal. Not yet a pair. */
function verifyTyreFile(bytes: Uint8Array, entry: TyreFileEntry): unknown {
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	if (sha256 !== entry.sha256) {
		throw new ReleaseFailure(
			"file_hash_mismatch",
			`${entry.file}: sha256 ${sha256.slice(0, 12)}… but the manifest says ${entry.sha256.slice(0, 12)}…`,
		);
	}
	let body: unknown;
	try {
		body = JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		throw new ReleaseFailure("tyre_sizes_invalid", `${entry.file} is not JSON`);
	}
	const document = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
	if (document.schema !== entry.schema) {
		throw new ReleaseFailure(
			"tyre_sizes_invalid",
			`${entry.file} is ${JSON.stringify(document.schema)}, the manifest says ${entry.schema}`,
		);
	}
	// The seal is recomputed from the content at the gate below. Here it only has to be the one the manifest
	// approved: a well-formed list that is not the approved one is not the delivery.
	if (document.self_sha256 !== entry.selfSha256) {
		throw new ReleaseFailure(
			"tyre_sizes_invalid",
			`${entry.file} carries a seal other than the one the manifest names`,
		);
	}
	return body;
}

/**
 * Both verified files → the pair in use, in one step. Throws with the contract code when the two are not a
 * pair this process may serve; nothing has changed then.
 */
function adoptTyreSizes(entry: TyreSizesEntry, indexBytes: Uint8Array, familiesBytes: Uint8Array): void {
	const index = verifyTyreFile(indexBytes, entry.index);
	const families = verifyTyreFile(familiesBytes, entry.families);
	const id = (index as { id?: unknown }).id;
	if (id !== entry.id) {
		throw new ReleaseFailure(
			"tyre_sizes_invalid",
			`${entry.index.file} is the list ${JSON.stringify(id)}, the manifest says ${JSON.stringify(entry.id)}`,
		);
	}
	const activation = activateTyreLists(index, families, entry.release);
	if (!activation.ok) throw new ReleaseFailure("tyre_sizes_invalid", activation.reason);
}

async function activateTyreSizes(state: ReleaseState, config: ReleaseConfig): Promise<void> {
	const tyres = state.tyreSizes;
	const entry = tyres.desired;
	const manifest = state.manifest.held?.manifest;
	if (!entry || !manifest || tyres.retryAt > wallClockMs()) return;
	if (tyres.active && sameTyrePair(tyres.active.entry, entry)) return;

	try {
		const indexBytes = await downloadFile(
			fileUrl(manifest.base, entry.index.file),
			entry.index.bytes,
			config.fileTimeoutMs,
		);
		const familiesBytes = await downloadFile(
			fileUrl(manifest.base, entry.families.file),
			entry.families.bytes,
			config.fileTimeoutMs,
		);
		adoptTyreSizes(entry, indexBytes, familiesBytes);
		tyres.active = { entry, activatedAt: wallClockMs() };
		tyres.fault = null;
		tyres.failures = 0;
		tyres.retryAt = 0;
		state.logged.delete("tyre-sizes");
		console.log(
			`[release] tyre sizes active: ${entry.id} release ${entry.release} ` +
				`(list ${entry.index.selfSha256.slice(0, 12)}…, families ${entry.families.selfSha256.slice(0, 12)}…)`,
		);
		state.cache.dirty = true;
		await remember(state, config, entry.index.file, indexBytes);
		await remember(state, config, entry.families.file, familiesBytes);
	} catch (error) {
		const fault =
			error instanceof ReleaseFailure
				? error.fault
				: { code: "file_unreachable" as const, message: describe(error) };
		tyres.fault = fault;
		tyres.failures += 1;
		tyres.retryAt = wallClockMs() + backoff(tyres.failures);
		const keeping = tyres.active
			? `keeping release ${tyres.active.entry.release}`
			: "keeping the build's own list";
		logOnce(state, "tyre-sizes", `tyre sizes: ${fault.code}: ${fault.message}; ${keeping}`, "error");
	}
}

/** Verified bytes → the list, or the contract code that says why they are not the one the manifest named. */
function verifyVehicleMedia(bytes: Uint8Array, entry: VehicleMediaEntry): VehicleMediaList {
	const parsed = parseVehicleMedia(bytes, entry);
	if (!parsed.ok) throw new ReleaseFailure("vehicle_media_invalid", `${entry.file}: ${parsed.reason}`);
	return parsed.list;
}

async function activateVehicleMedia(state: ReleaseState, config: ReleaseConfig): Promise<void> {
	const media = state.vehicleMedia;
	const entry = media.desired;
	const manifest = state.manifest.held?.manifest;
	if (!vehicleMediaEnabled() || !entry || !manifest || media.retryAt > wallClockMs()) return;
	const held = media.active?.list ?? null;
	if (held?.entry.release === entry.release) return;

	try {
		// The pointer's time limit, not a file's: the list is small, and the catalogue waits behind it.
		const bytes = await downloadFile(
			fileUrl(manifest.base, entry.file),
			entry.bytes,
			config.manifestTimeoutMs,
		);
		const { list, refused } = takeVehicleMedia(held, verifyVehicleMedia(bytes, entry));
		if (refused) throw new ReleaseFailure("vehicle_media_invalid", refused);
		media.active = { list, activatedAt: wallClockMs() };
		media.fault = null;
		media.failures = 0;
		media.retryAt = 0;
		state.logged.delete("vehicle-media");
		console.log(
			`[release] vehicle media active: ${entry.id} release ${entry.release} ` +
				`(${list.byVehicleId.size} vehicles, ${list.revoked.length} withdrawn, ${list.faults.length} left out)`,
		);
		for (const { mediaId, reason } of list.faults.slice(0, 20))
			console.warn(`[release] vehicle media: ${mediaId ?? "an entry"} left out: ${reason}`);
		state.cache.dirty = true;
		await remember(state, config, entry.file, bytes);
	} catch (error) {
		const fault =
			error instanceof ReleaseFailure
				? error.fault
				: { code: "file_unreachable" as const, message: describe(error) };
		media.fault = fault;
		media.failures += 1;
		media.retryAt = wallClockMs() + backoff(media.failures);
		const keeping = held ? `keeping release ${held.entry.release}` : "pages stay text";
		logOnce(state, "vehicle-media", `vehicle media: ${fault.code}: ${fault.message}; ${keeping}`, "error");
	}
}

// ── what is kept for the next boot ───────────────────────────────────────────

/** Keep verified bytes for the next boot. Best effort: a cache that cannot be written is one line, never a failure. */
async function remember(
	state: ReleaseState,
	config: ReleaseConfig,
	file: string,
	bytes: Uint8Array,
): Promise<void> {
	const dir = config.cacheDir;
	if (!dir) return;
	try {
		await storeFile(dir, file, bytes);
		state.cache.stored.add(file);
		state.logged.delete("cache");
	} catch (error) {
		state.cache.stored.delete(file);
		logOnce(state, "cache", `cache: ${file} not kept for the next boot: ${describe(error)}`, "warn");
	}
}

/** What is in use AND on disk, as a set a restart can take back. `null` when there is nothing to record. */
function keptSet(state: ReleaseState): CacheDocument | null {
	const content: Record<string, ContentEntry> = {};
	for (const [market, slot] of state.targets) {
		if (slot.active && state.cache.stored.has(slot.active.entry.file)) content[market] = slot.active.entry;
	}
	const active = state.fitment.active;
	const fitment = active && state.cache.stored.has(active.entry.file) ? active.entry : null;
	const pair = state.tyreSizes.active?.entry;
	// Both files or neither: half a pair on disk is nothing a restart could use.
	const tyreSizes =
		pair && state.cache.stored.has(pair.index.file) && state.cache.stored.has(pair.families.file)
			? pair
			: null;
	const pictures = state.vehicleMedia.active?.list;
	const vehicleMedia =
		pictures && state.cache.stored.has(pictures.entry.file)
			? { entry: pictures.entry, revoked: pictures.revoked }
			: null;
	if (fitment === null && tyreSizes === null && vehicleMedia === null && Object.keys(content).length === 0)
		return null;
	return {
		manifestVersion: state.manifest.held?.manifest.manifestVersion ?? null,
		content,
		fitment,
		tyreSizes,
		vehicleMedia,
	};
}

/**
 * Record what is in use when that has changed, then remove what nothing names any more.
 *
 * An empty set is never recorded over one that is there: "this boot has verified nothing yet" is not news,
 * and it is exactly the state every boot starts in.
 */
async function persist(state: ReleaseState, config: ReleaseConfig): Promise<void> {
	const dir = config.cacheDir;
	if (!dir || !state.cache.dirty) return;
	const held = keptSet(state);
	if (!held) {
		state.cache.dirty = false;
		return;
	}
	try {
		await writeActive(dir, held);
		state.cache.dirty = false;
		state.logged.delete("cache");
	} catch (error) {
		// Still dirty: the next pass tries again, so fixing the directory's permissions is enough.
		logOnce(state, "cache", `cache: what is in use was not recorded: ${describe(error)}`, "warn");
		return;
	}
	try {
		const removed = await prune(dir, new Set(filesOf(held)), wallClockMs());
		if (removed.length > 0)
			console.log(`[release] cache: removed ${removed.length} file(s) nothing names any more`);
	} catch (error) {
		logOnce(state, "cache:prune", `cache: pruning failed: ${describe(error)}`, "warn");
	}
}

/**
 * The first pass of a boot: take back what the last run had verified and in use, from disk, through the same
 * checks a download gets. It asks the network nothing and cannot fail the boot: what does not restore is
 * answered by the older settings, exactly as it is without a cache.
 */
async function restore(state: ReleaseState, config: ReleaseConfig): Promise<void> {
	const dir = config.cacheDir;
	if (!dir) return;
	let recorded: CacheDocument | null;
	try {
		recorded = await readActive(dir);
	} catch (error) {
		logOnce(state, "cache", `cache: ${describe(error)}; nothing restored`, "warn");
		return;
	}
	if (!recorded) return;

	const restored: string[] = [];
	const refused: string[] = [];

	// One read, one hash and one parse per file, however many markets name it.
	const files = new Map<string, ContentEntry[]>();
	for (const entry of Object.values(recorded.content)) {
		const key = [entry.file, entry.sha256, entry.bytes].join("|");
		files.set(key, [...(files.get(key) ?? []), entry]);
	}
	for (const entries of files.values()) {
		const head = entries[0];
		let snapshot: CatalogContentSnapshot;
		try {
			snapshot = verifyContent(await loadFile(dir, head.file, head.bytes), head);
		} catch (error) {
			const fault = error instanceof ReleaseFailure ? error.fault.message : describe(error);
			refused.push(`${entries.map((entry) => entry.market).join(",")} (${head.file}): ${fault}`);
			continue;
		}
		state.cache.stored.add(head.file);
		for (const entry of entries) {
			if (state.targets.get(entry.market)?.active) continue;
			const problem = entryProblem(entry, snapshot);
			if (problem) {
				refused.push(`${entry.market}: ${problem.message}`);
				continue;
			}
			// Only now does the market become a target: a record must not be able to add one the storefront refuses.
			target(state, entry.market).active = contentSlot(entry, snapshot);
			restored.push(`${entry.market}@${entry.release}`);
		}
		// Parsing a large file holds the event loop for a moment; let a request in between files.
		await new Promise<void>((resolve) => setImmediate(resolve));
	}

	const entry = recorded.fitment;
	if (entry && !state.fitment.active) {
		const started = performance.now();
		try {
			const bytes = await loadFile(dir, entry.file, entry.bytes);
			const dataset = verifyFitment(bytes, entry);
			const loadMs = Math.round(performance.now() - started);
			state.fitment.active = { entry, dataset, bytes: bytes.byteLength, loadMs, activatedAt: wallClockMs() };
			state.cache.stored.add(entry.file);
			restored.push(`fitment ${dataset.datasetVersion}`);
		} catch (error) {
			const fault = error instanceof ReleaseFailure ? error.fault.message : describe(error);
			refused.push(`fitment (${entry.file}): ${fault}`);
		}
	}

	const pair = recorded.tyreSizes;
	if (pair && !state.tyreSizes.active) {
		try {
			const indexBytes = await loadFile(dir, pair.index.file, pair.index.bytes);
			const familiesBytes = await loadFile(dir, pair.families.file, pair.families.bytes);
			adoptTyreSizes(pair, indexBytes, familiesBytes);
			state.tyreSizes.active = { entry: pair, activatedAt: wallClockMs() };
			state.cache.stored.add(pair.index.file);
			state.cache.stored.add(pair.families.file);
			restored.push(`tyre sizes ${pair.id}@${pair.release}`);
		} catch (error) {
			const fault = error instanceof ReleaseFailure ? error.fault.message : describe(error);
			refused.push(`tyre sizes (${pair.index.file}, ${pair.families.file}): ${fault}`);
		}
	}

	// Taken back whether or not the switch is on: what was seen withdrawn is not forgotten while it is off.
	const pictures = recorded.vehicleMedia;
	if (pictures && !state.vehicleMedia.active) {
		const kept = pictures.entry;
		try {
			if (new URL(kept.variantBase).origin !== new URL(config.manifestUrl).origin)
				throw new Error("it was published on another origin");
			const list = verifyVehicleMedia(await loadFile(dir, kept.file, kept.bytes), kept);
			state.vehicleMedia.active = {
				list: withRevocations(list, pictures.revoked),
				activatedAt: wallClockMs(),
			};
			state.cache.stored.add(kept.file);
			restored.push(`vehicle media ${kept.id}`);
		} catch (error) {
			const fault = error instanceof ReleaseFailure ? error.fault.message : describe(error);
			refused.push(`vehicle media (${kept.file}): ${fault}`);
		}
	}

	if (restored.length > 0) {
		console.log(
			`[release] restored from the cache: ${restored.join(
				", ",
			)}; the first manifest check decides what happens next`,
		);
	}
	if (refused.length > 0)
		logOnce(state, "cache:restore", `cache: not restored: ${refused.join("; ")}`, "warn");
}

/** Work through everything the manifest wants that is not yet active and is due. */
async function reconcile(state: ReleaseState, config: ReleaseConfig): Promise<void> {
	await activateVehicleMedia(state, config);
	const now = wallClockMs();
	const bySha = new Map<string, string[]>();
	for (const [market, slot] of state.targets) {
		const wanted = slot.desired;
		if (!wanted || slot.active?.entry.sha256 === wanted.sha256 || slot.retryAt > now) continue;
		bySha.set(wanted.sha256, [...(bySha.get(wanted.sha256) ?? []), market]);
	}
	for (const markets of bySha.values()) {
		await activateContent(state, config, markets);
		// Parsing ten megabytes holds the event loop for a moment; let a request in between files.
		await new Promise<void>((resolve) => setImmediate(resolve));
	}
	await activateFitment(state, config);
	await activateTyreSizes(state, config);
}

async function pass(state: ReleaseState, setting: ReleaseSetting): Promise<void> {
	if (setting.kind !== "on") return;
	try {
		// Before the network is asked anything: what the last run had verified is better than the older
		// settings for exactly as long as CFM takes to answer, and for as long as it does not.
		if (!state.cache.restored) {
			state.cache.restored = true;
			await restore(state, setting.config);
		}
		await checkManifest(state, setting.config);
		await reconcile(state, setting.config);
		await persist(state, setting.config);
	} catch (error) {
		// Everything anticipated is a status, not a throw. This is for what is not.
		console.error("[release] pass threw:", error);
	}
}

/** One pass, now. Never rejects, and a pass already running is joined rather than doubled. */
export function releaseSyncOnce(): Promise<void> {
	const setting = releaseSetting();
	if (setting.kind !== "on") return Promise.resolve();
	const state = shared();
	state.running ??= pass(state, setting).finally(() => {
		state.running = null;
	});
	return state.running;
}

function delayAfter(state: ReleaseState, config: ReleaseConfig): number {
	const slow = Math.min(MAX_BACKOFF_MS, config.pollMs * 2 ** Math.min(state.manifest.failures, 4));
	return Math.round(slow * (0.8 + Math.random() * 0.4));
}

function schedule(state: ReleaseState, delayMs: number): void {
	if (state.timer) clearTimeout(state.timer);
	state.timer = setTimeout(() => {
		state.timer = null;
		const setting = releaseSetting();
		if (setting.kind !== "on") return;
		void runDetached(() => releaseSyncOnce()).finally(() =>
			schedule(state, delayAfter(state, setting.config)),
		);
	}, delayMs);
	// A pending poll must not be a reason for the process to stay alive.
	state.timer.unref?.();
}

/**
 * Start following the manifest. Idempotent, never throws, never blocks the boot: the first pass runs in
 * the background, and until it has verified a file for a market (or restored one from the cache, which is
 * the same checks against local disk) that market is answered by the older `MAKY_CATALOG_CONTENT_*`
 * settings, so nothing a visitor sees changes while it happens.
 */
export function startReleaseSync(): void {
	const setting = releaseSetting();
	if (setting.kind === "invalid") {
		console.error(`[release] ${setting.reason}; release mode is OFF and the older settings stay in charge`);
		return;
	}
	if (setting.kind !== "on") {
		console.log("[release] mode=off (MAKY_RELEASE_MANIFEST_URL not set)");
		return;
	}
	const state = shared();
	if (state.started) return;
	state.started = true;

	const content = process.env.MAKY_CATALOG_CONTENT_PATH?.trim()
		? "path"
		: process.env.MAKY_CATALOG_CONTENT_URL?.trim()
			? "url"
			: "none";
	console.log(
		`[release] mode=manifest source=${describePointer(setting.config)} poll=${
			setting.config.pollMs / 1000
		}s ` +
			`boot=${state.bootId.slice(0, 8)} older-content-setting=${content} cache=${
				setting.config.cacheDir ?? "off"
			}`,
	);
	if (setting.config.cacheNote) console.warn(`[release] ${setting.config.cacheNote}`);
	if (content !== "none") {
		console.warn(
			`[release] MAKY_CATALOG_CONTENT_${content.toUpperCase()} is set next to the manifest. The manifest wins: ` +
				"the older setting answers for a market only until the manifest has verified a file for it, and never again after.",
		);
	}
	schedule(state, 0);
}

// ── what the rest of the process reads ───────────────────────────────────────

/**
 * The content a market is serving from a verified manifest file, or `null` when it has none yet.
 *
 * Synchronous and in memory on purpose: a render must never wait for a release, and a market that has
 * no verified file is answered by the caller's older source, not by a wait.
 */
export function releasedContent(market: string, language: string): CatalogContentLoad | null {
	const slot = (globalThis as WithState)[STATE]?.targets.get(market)?.active;
	if (!slot) return null;
	// A slot is only ever built for the language this market reads (`entryProblem`), so a mismatch here means
	// the caller asked for a different language than the market's own. Handing over prose in another language is
	// the one mistake the language check exists to prevent.
	return slot.load.status.language === language ? slot.load : null;
}

export type ReleasedFitment = {
	readonly dataset: FitmentDataset;
	readonly file: string;
	/** SHA-256 of the exact bytes the dataset was verified from. */
	readonly sha256: string;
	readonly bytes: number;
	readonly release: number;
	readonly activatedAt: number;
	readonly loadMs: number;
	readonly lastCheck: Check | null;
};

export function releasedFitment(): ReleasedFitment | null {
	const state = (globalThis as WithState)[STATE];
	const f = state?.fitment;
	if (!state || !f?.active) return null;
	const { entry, dataset, bytes, loadMs, activatedAt } = f.active;
	const m = state.manifest;
	// What was last ASKED: the manifest, and the file when the manifest named a newer one that failed.
	const lastCheck: Check | null =
		m.checkedAt === null
			? null
			: {
					at: m.checkedAt,
					outcome: f.fault ? "failed" : m.outcome ?? "unchanged",
					reason: (f.fault ?? m.fault)?.code ?? null,
				};
	return {
		dataset,
		file: entry.file,
		sha256: entry.sha256,
		bytes,
		release: entry.release,
		activatedAt,
		loadMs,
		lastCheck,
	};
}

/**
 * The vehicle pictures in use, and the loader's clock to judge their dates by, or `null` when there are none.
 *
 * The clock comes with the list because a render may not read one itself (`wallClockMs`).
 */
export function releasedVehicleMedia(): { readonly list: VehicleMediaList; readonly now: number } | null {
	const active = (globalThis as WithState)[STATE]?.vehicleMedia.active;
	return active && vehicleMediaEnabled() ? { list: active.list, now: wallClockMs() } : null;
}

// ── a read-only view, for the status document ────────────────────────────────

export type TargetView = {
	readonly market: string;
	readonly desired: ContentEntry | null;
	readonly active: {
		readonly entry: ContentEntry;
		readonly pageCount: number;
		readonly activatedAt: number;
	} | null;
	readonly fault: ReleaseFault | null;
};

export type ReleaseView = {
	readonly setting: ReleaseSetting;
	readonly bootId: string;
	readonly startedAt: number;
	readonly manifest: {
		readonly version: number | null;
		readonly sha256: string | null;
		readonly checkedAt: number | null;
		readonly outcome: "new" | "unchanged" | "failed" | null;
		readonly fault: ReleaseFault | null;
	};
	readonly targets: readonly TargetView[];
	readonly fitment: {
		readonly desired: FitmentEntry | null;
		readonly active: {
			readonly entry: FitmentEntry;
			readonly datasetHash: string;
			readonly activatedAt: number;
		} | null;
		readonly fault: ReleaseFault | null;
	};
	readonly tyreSizes: {
		readonly desired: TyreSizesEntry | null;
		readonly active: { readonly entry: TyreSizesEntry; readonly activatedAt: number } | null;
		readonly fault: ReleaseFault | null;
	};
	/** `null` while the switch is off: a process that shows no pictures has none to confirm. */
	readonly vehicleMedia: {
		readonly desired: VehicleMediaEntry | null;
		readonly active: { readonly list: VehicleMediaList; readonly activatedAt: number } | null;
		readonly fault: ReleaseFault | null;
	} | null;
};

/** A copy of what this process holds. Reading it loads nothing, contacts nothing and changes nothing. */
export function inspectRelease(): ReleaseView {
	const setting = releaseSetting();
	const state = shared();
	const m = state.manifest;
	return {
		setting,
		bootId: state.bootId,
		startedAt: state.startedAt,
		manifest: {
			version: m.held?.manifest.manifestVersion ?? null,
			sha256: m.held?.sha256 ?? null,
			checkedAt: m.checkedAt,
			outcome: m.outcome,
			fault: m.fault,
		},
		targets: [...state.targets].map(([market, slot]) => ({
			market,
			desired: slot.desired,
			fault: slot.fault,
			active: slot.active
				? {
						entry: slot.active.entry,
						pageCount: slot.active.load.status.pageCount,
						activatedAt: slot.active.activatedAt,
					}
				: null,
		})),
		fitment: {
			desired: state.fitment.desired,
			fault: state.fitment.fault,
			active: state.fitment.active
				? {
						entry: state.fitment.active.entry,
						datasetHash: state.fitment.active.dataset.datasetHash,
						activatedAt: state.fitment.active.activatedAt,
					}
				: null,
		},
		tyreSizes: {
			desired: state.tyreSizes.desired,
			fault: state.tyreSizes.fault,
			active: state.tyreSizes.active ? { ...state.tyreSizes.active } : null,
		},
		vehicleMedia: vehicleMediaEnabled()
			? {
					desired: state.vehicleMedia.desired,
					fault: state.vehicleMedia.fault,
					active: state.vehicleMedia.active ? { ...state.vehicleMedia.active } : null,
				}
			: null,
	};
}
