import "server-only";

import { createHash } from "node:crypto";

import { fileUrl } from "@/lib/catalog-release/manifest";
import { downloadFile, releasedVehicleMedia } from "@/lib/catalog-release/sync";

import { type VehicleMediaVariant, vehicleMediaVariantFor } from "./contract";

/**
 * The files of the approved vehicle pictures, as this server hands them to a browser.
 *
 * Whether a file may be handed out is asked of the list in use on every request, before and after its bytes are
 * at hand. That is what makes a withdrawal hold for a page saved before it, for an address somebody copied and
 * for a file this process still remembers. The bytes come from CFM once, are checked against the size and the
 * SHA-256 the list states, and stay in memory under that hash: nothing is written to disk.
 */

/** A page's picture is 5 to 60 KB, so this holds several hundred of them. */
const MEMORY_MAX_BYTES = 32 * 1_048_576;
/** Larger than any variant CFM makes (960 px wide). A list that claims more is not believed. */
const VARIANT_MAX_BYTES = 2 * 1_048_576;
const TIMEOUT_MS = 8_000;
/** How long a file that could not be read is not asked for again. */
const RETRY_AFTER_MS = 30_000;

/** Oldest use first, which is the order a `Map` keeps. */
const held = new Map<string, Uint8Array>();
let heldBytes = 0;
const pending = new Map<string, Promise<Uint8Array>>();
const failedUntil = new Map<string, number>();

/** Exported for tests only: the memory belongs to the process. */
export function __forgetVehicleMediaFiles(): void {
	held.clear();
	heldBytes = 0;
	pending.clear();
	failedUntil.clear();
}

function remember(sha256: string, bytes: Uint8Array): void {
	held.set(sha256, bytes);
	heldBytes += bytes.byteLength;
	for (const [oldest, { byteLength }] of held) {
		if (heldBytes <= MEMORY_MAX_BYTES) break;
		held.delete(oldest);
		heldBytes -= byteLength;
	}
}

async function download(base: string, variant: VehicleMediaVariant): Promise<Uint8Array> {
	const bytes = await downloadFile(
		fileUrl(base, variant.file),
		variant.bytes,
		TIMEOUT_MS,
		`image/${variant.format}`,
	);
	if (createHash("sha256").update(bytes).digest("hex") !== variant.sha256)
		throw new Error("sha256 differs from the list");
	return new Uint8Array(bytes);
}

async function bytesOf(base: string, variant: VehicleMediaVariant, now: number) {
	const { sha256 } = variant;
	const known = held.get(sha256);
	if (known) {
		held.delete(sha256);
		held.set(sha256, known);
		return known;
	}
	if ((failedUntil.get(sha256) ?? 0) > now) return null;
	let request = pending.get(sha256);
	if (!request) {
		request = download(base, variant).finally(() => pending.delete(sha256));
		pending.set(sha256, request);
		request.then(
			(bytes) => {
				failedUntil.delete(sha256);
				remember(sha256, bytes);
			},
			(error: unknown) => {
				failedUntil.set(sha256, now + RETRY_AFTER_MS);
				console.warn(`[vehicle-media] ${variant.file}:`, error instanceof Error ? error.message : error);
			},
		);
	}
	return request.catch(() => null);
}

export type VehicleMediaFile =
	| { readonly kind: "file"; readonly bytes: Uint8Array; readonly variant: VehicleMediaVariant }
	/** Not a file this market may have now: unknown, expired, withdrawn, or pictures are switched off. */
	| { readonly kind: "refused" }
	/** Approved, but its bytes could not be read or are not the approved ones. */
	| { readonly kind: "unavailable" };

export async function vehicleMediaFile(market: string, file: string): Promise<VehicleMediaFile> {
	const allowed = () => {
		const released = releasedVehicleMedia();
		const variant = released && vehicleMediaVariantFor(released.list, { file, market, now: released.now });
		return released && variant ? { ...released, variant } : null;
	};
	const before = allowed();
	if (!before) return { kind: "refused" };
	const { variant, list, now } = before;
	if (variant.bytes > VARIANT_MAX_BYTES) return { kind: "unavailable" };
	const bytes = await bytesOf(list.entry.variantBase, variant, now);
	// Asked again: the withdrawal may have arrived while CFM was answering.
	if (!allowed()) return { kind: "refused" };
	return bytes ? { kind: "file", bytes, variant } : { kind: "unavailable" };
}
