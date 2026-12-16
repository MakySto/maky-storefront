import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { expect, it } from "vitest";

// Only the child gets --expose-gc. Count surviving request contexts directly so the test
// is independent of allocator behaviour and the memory used by other Vitest workers.
const probe = `
	import { AsyncLocalStorage } from "node:async_hooks";
	import assert from "node:assert/strict";
	import { setImmediate } from "node:timers/promises";
	import cache from "./use-cache-handler.mjs";

	const requests = new AsyncLocalStorage();
	async function retainedAfter(operation) {
		const refs = [];
		for (let i = 0; i < 100; i++) {
			await requests.run({ id: i }, () => {
				refs.push(new WeakRef(requests.getStore()));
				return operation(String(i));
			});
		}
		// WeakRef keeps its target alive until the end of the current job.
		for (let i = 0; i < 3; i++) {
			await setImmediate();
			global.gc();
		}
		return refs.filter(ref => ref.deref() !== undefined).length;
	}

	const writes = await retainedAfter(key => {
		const value = new ReadableStream({
			start(controller) {
				controller.enqueue(new TextEncoder().encode(key));
				controller.close();
			},
		});
		const entry = { value, tags: [], timestamp: Date.now(), stale: 30, revalidate: 300, expire: 3600 };
		return cache.set(key, Promise.resolve(entry));
	});

	const hits = await retainedAfter(async key => {
		const entry = await cache.get(key, []);
		assert.ok(entry, "Expected cache hit for " + key);
		// Next's SharedCacheEntry.fork() tees the result again on every hit.
		const [served] = entry.value.tee();
		assert.equal(await new Response(served).text(), key);
	});
	console.log(JSON.stringify({ writes, hits }));
`;

it("keeps cached values without retaining the requests that wrote or read them", async () => {
	const { stdout } = await promisify(execFile)(process.execPath, [
		"--expose-gc",
		"--input-type=module",
		"-e",
		probe,
	]);
	const { writes, hits } = JSON.parse(stdout) as { writes: number; hits: number };
	// Allow one context for runtime initialization in the first request.
	expect(writes).toBeLessThanOrEqual(1);
	expect(hits).toBeLessThanOrEqual(1);
});
