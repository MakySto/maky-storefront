import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { proxy } from "./proxy";

vi.mock("./lib/live-categories", () => ({ keepLiveCategoriesFresh: vi.fn() }));

/**
 * Next renders the page again when the answer to a server action carries a cookie. On these
 * pages that would replace the form of a customer who was signed out meanwhile by the login, or take away
 * a contact form that was switched off, with everything written in it.
 */
const answer = (path: string, headers: Record<string, string>) =>
	proxy(new NextRequest(new URL(`https://maky.store${path}`), { method: "POST", headers }));

const action = { "next-action": "00abc", cookie: "maky-market=sk" };

it.each(["/sk/odstupenie-od-zmluvy", "/sk/account/orders/4821", "/sk/kontakt"])(
	"an action of %s comes back without a cookie",
	async (path) => {
		const response = await answer(path, action);
		expect(response.headers.get("set-cookie")).toBeNull();
		expect(response.headers.get("x-channel")).toBe("sk-eur");
	},
);

it.each([
	["the first visit", "/sk/odstupenie-od-zmluvy", { "next-action": "00abc" }],
	["a browser from another market", "/sk/odstupenie-od-zmluvy", { ...action, cookie: "maky-market=cz" }],
	["an ordinary request", "/sk/odstupenie-od-zmluvy", { cookie: "maky-market=sk" }],
	["an action of another page", "/sk/kosik", action],
	["an action of the list of orders", "/sk/account/orders", action],
])("%s gets the cookie as before", async (_what, path, headers) => {
	expect((await answer(path, headers)).headers.get("set-cookie")).toContain("maky-market=sk");
});
