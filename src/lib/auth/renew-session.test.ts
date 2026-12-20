import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountErrorCode, RefreshStorefrontSessionDocument } from "@/gql/graphql";
import { ACCESS_TOKEN_MAX_AGE } from "./constants";
import { renewSession as renewWithQuery } from "./renew-session";
import { sessionCookieNames } from "./storefront-tokens";

const api = "https://shop.example/graphql/";
const otherApi = "https://other.example/graphql/";
const names = sessionCookieNames(api);
const refresh = "fixture+A=/";
const request = vi.fn<typeof fetch>();
const rerender = vi.fn();
const cookies = new Map<string, string>();
const writes: string[] = [];

// These fixtures only carry the issuer and expiry hints the storefront reads.
function token(iss = api, seconds = 900) {
	const payload = { iss, exp: Math.floor(Date.now() / 1000) + seconds };
	return "fixture." + btoa(JSON.stringify(payload)).replace(/=+$/, "") + ".test";
}

function answer(value: string | null, code?: AccountErrorCode) {
	return Response.json({ data: { tokenRefresh: { token: value, errors: code ? [{ code }] : [] } } });
}

beforeEach(() => {
	vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", api);
	vi.stubGlobal("fetch", request);
	vi.stubGlobal("navigator", {});
	vi.stubGlobal("location", { protocol: "https:" });
	cookies.set("maky-market", "sk");
	cookies.set(names.refresh, encodeURIComponent(refresh));
	vi.stubGlobal("document", {
		get cookie() {
			return Array.from(cookies, ([key, value]) => key + "=" + value).join("; ");
		},
		set cookie(value: string) {
			writes.push(value);
			const [pair, ...attributes] = value.split("; ");
			const [key, encoded] = pair.split("=");
			if (attributes.includes("Max-Age=0")) cookies.delete(key);
			else cookies.set(key, encoded);
		},
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	request.mockReset();
	rerender.mockReset();
	cookies.clear();
	writes.length = 0;
});

const renewSession = renewWithQuery.bind(null, RefreshStorefrontSessionDocument.toString());

describe("storefront session renewal", () => {
	it("shares the generated mutation and one router update across concurrent observers", async () => {
		const next = token();
		request.mockResolvedValueOnce(answer(next));
		const observers = [rerender, vi.fn(), vi.fn()];
		expect(await Promise.all(observers.map((observer) => renewSession(observer)))).toEqual([
			true,
			true,
			true,
		]);
		expect(observers.flatMap((observer) => observer.mock.calls)).toHaveLength(1);
		expect(request).toHaveBeenCalledOnce();
		const [url, options] = request.mock.calls[0];
		expect(url).toBe(api);
		expect(options).toMatchObject({
			method: "POST",
			cache: "no-store",
			credentials: "omit",
			redirect: "error",
			referrerPolicy: "no-referrer",
			signal: expect.any(AbortSignal),
		});
		expect(new Headers(options?.headers).has("Authorization")).toBe(false);
		expect(JSON.parse(String(options?.body))).toEqual({
			query: RefreshStorefrontSessionDocument.toString(),
			variables: { refreshToken: refresh },
		});
		expect(writes).toEqual([
			names.access + "=" + next + "; Path=/; SameSite=Lax; Max-Age=" + ACCESS_TOKEN_MAX_AGE + "; Secure",
		]);
		expect(cookies.get(names.refresh)).toBe(encodeURIComponent(refresh));
	});

	it("uses the server clock even when an old cookie looks current on the device and expires mid-request", async () => {
		const now = Date.now();
		cookies.set(names.access, token(api, 30));
		const next = token(api, 900);
		request.mockImplementationOnce(async () => {
			cookies.delete(names.access);
			return answer(next);
		});
		expect(await renewSession(rerender, now + 60_000)).toBe(true);
		expect(request).toHaveBeenCalledOnce();
		expect(cookies.get(names.access)).toBe(next);
	});

	it("ignores another API's SDK cookies, old keys and unrelated guest cookies", async () => {
		cookies.delete(names.refresh);
		const other = sessionCookieNames(otherApi);
		cookies.set(other.access, token(otherApi));
		cookies.set(other.refresh, "other");
		cookies.set("legacy_saleor_auth_module_refresh_token", "legacy");
		expect(await renewSession(rerender)).toBe(false);
		expect(request).not.toHaveBeenCalled();
		expect(rerender).not.toHaveBeenCalled();
		expect(writes).toEqual([]);
	});

	it("rechecks the cookie after acquiring the lock when another tab has renewed", async () => {
		const lock = vi.fn(async (_key: string, _options: unknown, run: () => Promise<boolean>) => {
			cookies.set(names.access, token());
			return run();
		});
		vi.stubGlobal("navigator", { locks: { request: lock } });
		cookies.set(names.access, token(api, -1));
		expect(await renewSession(rerender)).toBe(true);
		expect(lock).toHaveBeenCalledExactlyOnceWith(
			"maky:session-renewal",
			{ signal: expect.any(AbortSignal) },
			expect.any(Function),
		);
		expect(request).not.toHaveBeenCalled();
		expect(rerender).toHaveBeenCalledOnce();
		expect(writes).toEqual([]);
	});

	it("does not bypass a busy lock on timeout and releases the pending promise", async () => {
		const lock = vi.fn().mockRejectedValueOnce(new DOMException("busy", "TimeoutError"));
		vi.stubGlobal("navigator", { locks: { request: lock } });
		expect(await renewSession(rerender)).toBe(false);
		expect(request).not.toHaveBeenCalled();
		expect(writes).toEqual([]);
		expect(rerender).not.toHaveBeenCalled();
		vi.stubGlobal("navigator", {});
		request.mockResolvedValueOnce(answer(token()));
		expect(await renewSession(rerender)).toBe(true);
	});

	it.each([429, 500, 503, "offline", "timeout", "bad JSON", "GraphQL"] as const)(
		"preserves both cookies on %s and permits recovery",
		async (failure) => {
			cookies.set(names.access, token(api, -1));
			const previous = document.cookie;
			if (typeof failure === "number") request.mockResolvedValueOnce(new Response(null, { status: failure }));
			else if (failure === "offline") request.mockRejectedValueOnce(new TypeError("offline"));
			else if (failure === "timeout") {
				const controller = new AbortController();
				vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(controller.signal);
				request.mockImplementationOnce(async (_url, init) => {
					controller.abort(new DOMException("timeout", "TimeoutError"));
					init?.signal?.throwIfAborted();
					return answer(token());
				});
			} else if (failure === "bad JSON") request.mockResolvedValueOnce(new Response("bad"));
			else
				request.mockResolvedValueOnce(
					Response.json({
						errors: [{ message: "partial" }],
						data: { tokenRefresh: { token: token(), errors: [] } },
					}),
				);
			expect(await renewSession(rerender)).toBe(false);
			if (failure === "timeout") expect(AbortSignal.timeout).toHaveBeenCalledWith(5000);
			expect(request).toHaveBeenCalledOnce();
			expect(writes).toEqual([]);
			expect(document.cookie).toBe(previous);
			expect(rerender).not.toHaveBeenCalled();
			request.mockResolvedValueOnce(answer(token()));
			expect(await renewSession(rerender)).toBe(true);
			expect(rerender).toHaveBeenCalledOnce();
		},
	);

	it.each([
		AccountErrorCode.JwtInvalidToken,
		AccountErrorCode.JwtSignatureExpired,
		AccountErrorCode.JwtDecodeError,
	])("clears only the rejected refresh cookie on %s", async (code) => {
		const expired = token(api, -1);
		cookies.set(names.access, expired);
		request.mockResolvedValueOnce(answer(null, code));
		expect(await renewSession(rerender)).toBe(false);
		expect(cookies.has(names.refresh)).toBe(false);
		expect(cookies.get(names.access)).toBe(expired);
		expect(await renewSession(rerender)).toBe(false);
		expect(request).toHaveBeenCalledOnce();
		expect(rerender).not.toHaveBeenCalled();
	});

	it("does not persist malformed, expired or foreign tokens, or refresh the route", async () => {
		for (const bad of [null, "malformed", token(api, -1), token(otherApi)]) {
			request.mockResolvedValueOnce(answer(bad));
			expect(await renewSession(rerender)).toBe(false);
		}
		expect(writes).toEqual([]);
		expect(rerender).not.toHaveBeenCalled();
	});

	it.each(["logout", "replacement", "replacement during rejection"])(
		"ignores a late response after %s",
		async (event) => {
			let finish!: (response: Response) => void;
			request.mockReturnValueOnce(
				new Promise((resolve) => {
					finish = resolve;
				}),
			);
			const pending = renewSession(rerender);
			expect(request).toHaveBeenCalledOnce();
			if (event === "logout") cookies.delete(names.refresh);
			else cookies.set(names.refresh, "fixtureB");
			const previous = document.cookie;
			finish(
				event === "replacement during rejection"
					? answer(null, AccountErrorCode.JwtInvalidToken)
					: answer(token()),
			);
			expect(await pending).toBe(false);
			expect(writes).toEqual([]);
			expect(document.cookie).toBe(previous);
			expect(rerender).not.toHaveBeenCalled();
		},
	);

	it("uses the access another tab stored meanwhile, without writing its own late answer", async () => {
		// Without Web Locks two tabs renew at once. The slower one finds a newer, usable access cookie.
		let finish!: (response: Response) => void;
		request.mockReturnValueOnce(
			new Promise((resolve) => {
				finish = resolve;
			}),
		);
		const pending = renewSession(rerender);
		cookies.set(names.access, token(api, 300));
		const previous = document.cookie;
		finish(answer(token()));
		expect(await pending).toBe(true);
		expect(writes).toEqual([]);
		expect(document.cookie).toBe(previous);
		expect(rerender).toHaveBeenCalledOnce();
	});

	it("stays signed out when the access that appeared meanwhile is not usable", async () => {
		let finish!: (response: Response) => void;
		request.mockReturnValueOnce(
			new Promise((resolve) => {
				finish = resolve;
			}),
		);
		const pending = renewSession(rerender);
		cookies.set(names.access, token(otherApi));
		finish(answer(token()));
		expect(await pending).toBe(false);
		expect(writes).toEqual([]);
		expect(rerender).not.toHaveBeenCalled();
	});
});

describe("concurrent renewal when Web Locks are unavailable", () => {
	it.each(["ok", "503", "timeout", "GraphQL"])("rechecks the same session after %s", async (result) => {
		const next = token(api, 300);
		request.mockImplementationOnce(async () => {
			// A second tab has just renewed this same session while our request was in flight.
			cookies.set(names.access, next);
			if (result === "timeout") throw new DOMException("timeout", "TimeoutError");
			if (result === "503") return new Response(null, { status: 503 });
			if (result === "GraphQL") return Response.json({ errors: [{ message: "temporary" }] });
			return answer(token());
		});

		const accepted = await renewSession(rerender);
		expect(request).toHaveBeenCalledOnce();
		expect(writes).toEqual([]);
		expect(cookies.get(names.access)).toBe(next);
		expect(cookies.get(names.refresh)).toBe(encodeURIComponent(refresh));
		expect.soft(accepted).toBe(true);
		expect.soft(rerender).toHaveBeenCalledOnce();
	});

	it.each(["logout", "switch"])("does not revive the initial session after %s and 503", async (event) => {
		request.mockImplementationOnce(async () => {
			if (event === "logout") cookies.delete(names.refresh);
			else {
				cookies.set(names.refresh, "fixtureB");
				cookies.set(names.access, token(api, 300));
			}
			return new Response(null, { status: 503 });
		});
		expect(await renewSession(rerender)).toBe(false);
		expect(writes).toEqual([]);
		expect(rerender).not.toHaveBeenCalled();
	});
});
