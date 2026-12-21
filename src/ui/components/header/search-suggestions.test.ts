import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requestSuggestions } from "./search-suggestions";

const epos = { label: "Epos 2", href: "/sk/epos-2" };
const key = "channel=sk-eur&q=Thule+Epos+2";
const accept = vi.fn();
const read = vi.fn();
beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("fetch", read);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

it("combines quick edits and asks only for the last phrase", async () => {
	read.mockResolvedValue(Response.json([epos]));
	const stop = requestSuggestions("channel=sk-eur&q=Thule", false, accept);
	await vi.advanceTimersByTimeAsync(100);
	stop();
	requestSuggestions(key, false, accept);
	await vi.advanceTimersByTimeAsync(150);
	expect(read).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(10);
	expect(read).toHaveBeenCalledExactlyOnceWith(
		"/api/search/suggestions?" + key,
		expect.objectContaining({ signal: expect.any(AbortSignal) }),
	);
	expect(accept).toHaveBeenCalledExactlyOnceWith([epos]);
});

it("answers a paste immediately and discards malformed links", async () => {
	read.mockResolvedValue(Response.json([epos, null, { ...epos, href: "//example.test/other" }]));
	requestSuggestions(key, true, accept);
	await vi.advanceTimersByTimeAsync(0);
	expect(accept).toHaveBeenCalledExactlyOnceWith([epos]);
});

it("ignores an older car even when cancellation happens while decoding", async () => {
	let finish!: (value: unknown) => void;
	const delayed = new Promise((resolve) => {
		finish = resolve;
	});
	read.mockResolvedValueOnce({ ok: true, json: () => delayed }).mockResolvedValueOnce(Response.json([epos]));
	const close = requestSuggestions("channel=sk-eur&q=nosic", true, accept);
	await vi.advanceTimersByTimeAsync(0);
	close();
	expect(read.mock.calls[0][1].signal.aborted).toBe(true);
	requestSuggestions(key, true, accept);
	await vi.advanceTimersByTimeAsync(0);
	finish([{ kind: "vehicle", label: "Polo", href: "/sk/stresne-nosice" }]);
	await delayed;
	expect(accept).toHaveBeenCalledExactlyOnceWith([epos]);
});

it("does not publish an error response", async () => {
	read.mockResolvedValueOnce(Response.json([epos], { status: 503 })).mockRejectedValueOnce(Error("offline"));
	requestSuggestions(key, true, accept);
	requestSuggestions(key, false, accept);
	await vi.runAllTimersAsync();
	expect(accept).not.toHaveBeenCalled();
});
