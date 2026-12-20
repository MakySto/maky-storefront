import { afterEach, expect, it, vi } from "vitest";
import { signOutSession } from "@/lib/auth/bff-server";
import { logout } from "@/lib/auth/bff-client";
import { POST } from "./route";

vi.mock("@/lib/auth/bff-server", () => ({ signOutSession: vi.fn() }));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

const origin = "https://shop.example";
const headers = { host: "shop.example", origin, "x-maky-logout": "1" };
const request = (values: Record<string, string>) =>
	new Request(origin + "/api/auth/logout", { method: "POST", headers: values });

it.each([
	{ ...headers, "x-maky-logout": "" },
	{ ...headers, "sec-fetch-site": "cross-site" },
	{ ...headers, origin: "https://other.example" },
	{ ...headers, origin: "null" },
])("rejects a missing marker or an unrelated origin without clearing cookies", async (values) => {
	expect((await POST(request(values))).status).toBe(403);
	expect(signOutSession).not.toHaveBeenCalled();
});

it("only confirms sign-out after the server clears this session and returns no document", async () => {
	const response = await POST(request({ ...headers, "sec-fetch-site": "same-origin" }));
	expect(signOutSession).toHaveBeenCalledOnce();
	expect(response.status).toBe(204);
	expect(response.headers.get("Cache-Control")).toBe("no-store");
	expect(response.body).toBeNull();
});

it("does not confirm a failed logout", async () => {
	vi.mocked(signOutSession).mockRejectedValueOnce(new Error("unavailable"));
	await expect(POST(request(headers))).rejects.toThrow("unavailable");
});

it("uses the same-origin endpoint and accepts only its explicit confirmation", async () => {
	const send = vi
		.fn()
		.mockResolvedValueOnce(new Response(null, { status: 204 }))
		.mockResolvedValueOnce(new Response("Unexpected page"))
		.mockResolvedValueOnce(new Response(null, { status: 503 }));
	vi.stubGlobal("fetch", send);
	await expect(logout()).resolves.toBeUndefined();
	expect(send).toHaveBeenCalledWith(
		"/api/auth/logout",
		expect.objectContaining({
			method: "POST",
			headers: { "X-Maky-Logout": "1" },
			credentials: "same-origin",
			mode: "same-origin",
			redirect: "error",
		}),
	);
	await expect(logout()).rejects.toThrow("Logout not confirmed");
	await expect(logout()).rejects.toThrow("Logout not confirmed");
	expect(send).toHaveBeenCalledTimes(3);
});
