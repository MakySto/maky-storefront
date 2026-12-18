// The public "use cache" store. Page and fetch entries use cache-handler.mjs.
//
// Next 16.3.6 keeps one ReadableStream.tee() branch and forks it on every hit.
// On Node 24.24 that branch reaches the render's AsyncLocalStorage through
// ClosedPromiseHook.contextFrame. The LRU charges for the payload but keeps the
// whole request alive. A hit can attach a second request when Next forks the
// returned stream again. Only owned bytes and plain metadata may outlive a write.
//
// Next 16.5.3 buffers the stream in its own handler too and asks the same of any
// handler ("must not retain the stream after `set` resolves"). This one stays: it
// also charges for keys and tags and drops an entry larger than the store while
// reading it. Going back to Next's own is a change to measure by itself.
import { createDefaultCacheHandler } from "next/dist/server/lib/cache-handlers/default.js";
import {
	areTagsExpired,
	areTagsStale,
} from "next/dist/server/lib/incremental-cache/tags-manifest.external.js";
import { LRUCache } from "next/dist/server/lib/lru-cache.js";

import { CACHE_BYTES_PER_STORE } from "./src/config/cache-size.js";

/** @typedef {import("next/dist/server/lib/cache-handlers/types").CacheEntry} CacheEntry */

/**
 * Charge for the key, tags and per-entry overhead even for empty and tiny results.
 * An upper estimate for string storage is two bytes per UTF-16 code unit.
 */
function metadataSize(key, tags) {
	return 256 + key.length * 2 + tags.reduce((size, tag) => size + 32 + tag.length * 2, 0);
}

/** @param {CacheEntry} entry */
async function collect(key, entry, maxBytes) {
	const { value, tags, timestamp, stale, revalidate, expire } = entry;
	if (expire <= 0) return;
	const overhead = metadataSize(key, tags);
	if (overhead > maxBytes) return;
	const chunks = [];
	let length = 0;
	const reader = value.getReader();
	try {
		for (;;) {
			const { done, value: chunk } = await reader.read();
			if (done) break;
			length += chunk.byteLength;
			if (overhead + length > maxBytes) {
				// A tee's cancellation can wait for its sibling, which we don't own.
				void reader.cancel().catch(() => {});
				return;
			}
			if (chunk.byteLength) chunks.push(chunk);
		}
	} finally {
		reader.releaseLock();
	}

	// Copy out of subarrays and pooled buffers so the size we count is the size we keep.
	const bytes = new Uint8Array(length);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return { bytes, size: overhead + length, tags: [...tags], timestamp, stale, revalidate, expire };
}

/**
 * @param {number} maxBytes
 * @returns {import("next/dist/server/lib/cache-handlers/types").CacheHandler}
 */
export function createByteCache(maxBytes) {
	const cache = new LRUCache(maxBytes, (entry) => entry.size);
	const pending = new Map();

	return {
		// Keep Next's refreshTags, getExpiration and updateTags, including its shared
		// tag manifest and delayed expiry semantics. Its stream LRU stays empty.
		...createDefaultCacheHandler(maxBytes),

		async get(key) {
			while (pending.has(key)) await pending.get(key);
			const entry = cache.get(key);
			if (!entry) return;
			const { bytes, tags, timestamp, stale, revalidate, expire } = entry;
			const now = performance.timeOrigin + performance.now();
			if (now > timestamp + revalidate * 1000 || areTagsExpired(tags, timestamp)) {
				cache.remove(key);
				return;
			}

			return {
				tags: [...tags],
				timestamp,
				stale,
				expire,
				revalidate: areTagsStale(tags, timestamp) ? -1 : revalidate,
				value: new ReadableStream({
					start(controller) {
						controller.enqueue(bytes.slice());
						controller.close();
					},
				}),
			};
		},

		async set(key, pendingEntry) {
			const write = pendingEntry.then((entry) => collect(key, entry, maxBytes)).catch(() => undefined);
			pending.set(key, write);
			const entry = await write;
			// A late completion must neither replace a newer result nor release its waiters.
			if (pending.get(key) !== write) return;
			pending.delete(key);
			if (entry) cache.set(key, entry);
			else cache.remove(key);
		},
	};
}

export default createByteCache(CACHE_BYTES_PER_STORE);
