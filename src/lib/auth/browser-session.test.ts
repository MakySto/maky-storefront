import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { browserUserHint } from "./browser-session";
import { sessionCookieNames } from "./storefront-tokens";

const api = "https://shop.example/graphql/";
const names = sessionCookieNames(api);
const token = (id: unknown, iss = api) =>
	"sample." + btoa(JSON.stringify({ iss, user_id: id })).replace(/=+$/, "") + ".test";

beforeEach(() => {
	vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", api);
	vi.stubGlobal("document", { cookie: "other=unrelated" });
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

it("distinguishes logout, a renewed session and an account switch", () => {
	expect(browserUserHint()).toBeNull();
	document.cookie = names.refresh + "=" + token("A");
	expect(browserUserHint()).toBe("A");
	document.cookie += "; " + names.access + "=" + token("B");
	expect(browserUserHint()).toBe("B");
});

it.each(["bad", token(42), token(""), token("A", "https://other.example/")])(
	"does not accept an unknown identity hint (%#)",
	(value) => {
		document.cookie = names.access + "=" + value;
		expect(browserUserHint()).toBeUndefined();
	},
);

it("does not treat a denied cookie read as a confirmed logout", () => {
	vi.stubGlobal("document", {
		get cookie() {
			throw new Error("blocked");
		},
	});
	expect(browserUserHint()).toBeUndefined();
});
