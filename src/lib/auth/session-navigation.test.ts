import { afterEach, expect, it, vi } from "vitest";
import { logout } from "./bff-client";
import { sessionCookieNames } from "./storefront-tokens";
import { announceSessionChange, logoutToHome, watchForSessionChange } from "./session-navigation";

vi.mock("./bff-client", () => ({ logout: vi.fn() }));

function browser() {
	const location = { replace: vi.fn(), reload: vi.fn() };
	const body = { hidden: false };
	const tab = Object.assign(new EventTarget(), { location, localStorage });
	vi.stubGlobal("window", tab);
	vi.stubGlobal("document", Object.assign(new EventTarget(), { body, hidden: false }));
	return { location, body, tab };
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.mocked(logout).mockReset();
});

it("clears the session first, then replaces the document at the friendly market URL", async () => {
	const { location } = browser();
	const pending = logoutToHome("sk-eur");
	expect(logout).toHaveBeenCalledOnce();
	expect(location.replace).not.toHaveBeenCalled();
	expect(localStorage.length).toBe(0);
	await pending;
	expect(location.replace).toHaveBeenCalledWith("/sk");
	expect(localStorage.getItem("maky:session-change")).toMatch(/^\d+$/);
});

it("does not announce success when the logout action fails", async () => {
	const { location } = browser();
	vi.mocked(logout).mockRejectedValueOnce(new Error("offline"));
	await expect(logoutToHome("de-eur")).rejects.toThrow("offline");
	expect(location.replace).not.toHaveBeenCalled();
	expect(localStorage.length).toBe(0);
});

it("reacts to another tab's logout in this tab's market and removes the listener", () => {
	const { tab, location } = browser();
	const stop = watchForSessionChange("cz-czk");
	const signal = (key: string) =>
		tab.dispatchEvent(Object.assign(new Event("storage"), { key, newValue: "1" }));
	signal("wishlist");
	expect(location.replace).not.toHaveBeenCalled();
	signal("maky:session-change");
	expect(location.replace).toHaveBeenCalledWith("/cz");
	stop();
	signal("maky:session-change");
	expect(location.replace).toHaveBeenCalledOnce();
});

it("masks a frozen page and restores it only if no logout was missed", () => {
	const { tab, location, body } = browser();
	document.cookie = sessionCookie("A");
	const stop = watchForSessionChange("de-eur");
	const transition = (type: string, persisted = true) =>
		tab.dispatchEvent(Object.assign(new Event(type), { persisted }));
	transition("pagehide", false);
	expect(body.hidden).toBe(false);
	transition("pagehide");
	expect(body.hidden).toBe(true);
	transition("pageshow");
	expect(body.hidden).toBe(false);
	expect(location.replace).not.toHaveBeenCalled();
	expect(location.reload).not.toHaveBeenCalled();
	transition("pagehide");
	localStorage.setItem("maky:session-change", "1");
	transition("pageshow");
	expect(body.hidden).toBe(true);
	expect(location.replace).toHaveBeenCalledWith("/de");
	stop();
});

it("still logs out with blocked storage and rechecks frozen pages on the server", async () => {
	const { tab, location } = browser();
	Object.defineProperty(tab, "localStorage", {
		get() {
			throw new Error("blocked");
		},
	});
	const stop = watchForSessionChange("pl-pln");
	tab.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
	expect(location.reload).toHaveBeenCalledOnce();
	stop();
	await logoutToHome("pl-pln");
	expect(location.replace).toHaveBeenCalledWith("/pl");
});

it("discards a document when logout happened between navigation and hydration", () => {
	const { location, body } = browser();
	vi.stubGlobal("performance", { timeOrigin: Date.now() - 4000 });
	localStorage.setItem("maky:session-change", String(Date.now() - 1000));
	const stop = watchForSessionChange("sk-eur");
	expect(body.hidden).toBe(true);
	expect(location.replace).toHaveBeenCalledWith("/sk");
	stop();
});

it("does not redirect a fresh document after successful sign-in", () => {
	const { location } = browser();
	vi.stubGlobal("performance", { timeOrigin: Date.now() - 1000 });
	localStorage.setItem("maky:session-change", String(Date.now() - 4000));
	const stop = watchForSessionChange("sk-eur");
	expect(location.replace).not.toHaveBeenCalled();
	stop();
});

it("leaves a tab alone when its menu mounts after a sign-in elsewhere re-rendered the header", () => {
	// A guest tab opened before the sign-in: the change is newer than the document, and the menu
	// mounts in the browser after an add to cart re-rendered the header from the current cookies.
	const { tab, location, body } = browser();
	vi.stubGlobal("performance", { timeOrigin: Date.now() - 60_000 });
	localStorage.setItem("maky:session-change", String(Date.now() - 5000));
	const stop = watchForSessionChange("sk-eur", false);
	expect(body.hidden).toBe(false);
	expect(location.replace).not.toHaveBeenCalled();
	// It still follows a change that happens from now on.
	tab.dispatchEvent(Object.assign(new Event("storage"), { key: "maky:session-change", newValue: "2" }));
	expect(location.replace).toHaveBeenCalledWith("/sk");
	stop();
});

it("header and account react to a single change with a single navigation", () => {
	const { tab, location, body } = browser();
	const stopMenu = watchForSessionChange("sk-eur", false);
	const stopAccount = watchForSessionChange("sk-eur", false);
	try {
		tab.dispatchEvent(Object.assign(new Event("storage"), { key: "maky:session-change", newValue: "2" }));
		expect(body.hidden).toBe(true);
		expect(location.replace).toHaveBeenCalledWith("/sk");
		expect(location.replace).toHaveBeenCalledOnce();
	} finally {
		stopMenu();
		stopAccount();
	}
});

it("rechecks a late account response at the current URL after a session change", () => {
	const { location, body } = browser();
	vi.stubGlobal("performance", { timeOrigin: Date.now() - 10_000 });
	localStorage.setItem("maky:session-change", String(Date.now() - 1000));
	const stopMenu = watchForSessionChange("sk-eur", false);
	expect(body.hidden).toBe(false);
	const stopAccount = watchForSessionChange("sk-eur", false, true);
	expect(body.hidden).toBe(true);
	expect(location.reload).toHaveBeenCalledOnce();
	expect(location.replace).not.toHaveBeenCalled();
	stopMenu();
	stopAccount();
});

it("keeps the account protected when the header disappears and removes the last listener", () => {
	const { tab, location } = browser();
	const stopMenu = watchForSessionChange("sk-eur");
	const stopAccount = watchForSessionChange("sk-eur", true, true);
	stopMenu();
	tab.dispatchEvent(Object.assign(new Event("storage"), { key: "maky:session-change", newValue: "3" }));
	expect(location.replace).toHaveBeenCalledOnce();
	stopAccount();
	const stopAgain = watchForSessionChange("de-eur");
	tab.dispatchEvent(Object.assign(new Event("storage"), { key: "maky:session-change", newValue: "4" }));
	expect(location.replace).toHaveBeenLastCalledWith("/de");
	expect(location.replace).toHaveBeenCalledTimes(2);
	stopAgain();
});

it("can signal another open account when storage is disabled without sending identity data", async () => {
	const { tab, location } = browser();
	const listener = { postMessage: vi.fn(), onmessage: null as (() => void) | null, close: vi.fn() };
	const sender = { postMessage: vi.fn(), close: vi.fn() };
	const create = vi.fn().mockReturnValueOnce(listener).mockReturnValueOnce(sender);
	Object.defineProperty(tab, "BroadcastChannel", {
		value: function () {
			return create();
		},
	});
	Object.defineProperty(tab, "localStorage", {
		get() {
			throw new Error("disabled");
		},
	});
	const stop = watchForSessionChange("de-eur", true, true);
	await logoutToHome("sk-eur");
	expect(create).toHaveBeenCalledOnce();
	expect(listener.postMessage).toHaveBeenCalledWith("changed");
	expect(listener.close).not.toHaveBeenCalled();
	expect(location.replace).toHaveBeenCalledOnce();
	expect(location.replace).toHaveBeenCalledWith("/sk");
	listener.onmessage?.();
	expect(location.replace).toHaveBeenLastCalledWith("/de");
	stop();
	expect(listener.close).toHaveBeenCalledOnce();

	// No watcher remains, so use and close a short-lived channel.
	await logoutToHome("sk-eur");
	expect(sender.postMessage).toHaveBeenCalledWith("changed");
	expect(sender.close).toHaveBeenCalledOnce();
});

it("listens for quota failures even with readable storage and uses one channel per document", () => {
	const { tab, location, body } = browser();
	const bus = { postMessage: vi.fn(), onmessage: null as (() => void) | null, close: vi.fn() };
	const opened = vi.fn();
	Object.defineProperty(tab, "BroadcastChannel", {
		value: function (name: string) {
			opened(name);
			return bus;
		},
	});
	Object.defineProperty(tab, "localStorage", {
		value: {
			getItem: () => null,
			setItem: () => {
				throw new DOMException("full", "QuotaExceededError");
			},
		},
	});
	const stop = watchForSessionChange("de-eur");
	const stopAccount = watchForSessionChange("de-eur", true, true);
	expect(opened).toHaveBeenCalledOnce();
	expect(opened).toHaveBeenCalledWith("maky:session-change");
	announceSessionChange();
	expect(bus.postMessage).toHaveBeenCalledWith("changed");
	expect(location.replace).not.toHaveBeenCalled();
	stop();
	expect(bus.close).not.toHaveBeenCalled();
	bus.onmessage?.();
	tab.dispatchEvent(Object.assign(new Event("storage"), { key: "maky:session-change", newValue: "1" }));
	expect(location.replace).toHaveBeenCalledOnce();
	expect(location.replace).toHaveBeenCalledWith("/de");
	expect(body.hidden).toBe(true);
	stopAccount();
	expect(bus.close).toHaveBeenCalledOnce();
});

function sessionCookie(id: string, generation = 1) {
	const api = "https://shop.example/graphql/";
	vi.stubEnv("NEXT_PUBLIC_SALEOR_API_URL", api);
	return id
		? sessionCookieNames(api).access +
				"=x." +
				btoa(JSON.stringify({ iss: api, user_id: id, generation })) +
				".test"
		: "";
}

it("revalidates on return when an opaque cookie cannot reveal an account switch", () => {
	const { tab, location, body } = browser();
	document.cookie = sessionCookie("A").split("=")[0] + "=opaque";
	const stop = watchForSessionChange("sk-eur");
	tab.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
	expect(body.hidden).toBe(true);
	expect(location.reload).toHaveBeenCalledOnce();
	stop();
});

it.each(["", "B"])("keeps a frozen account hidden after a missed session change to %j", (next) => {
	const { tab, location, body } = browser();
	document.cookie = sessionCookie("A");
	const stop = watchForSessionChange("sk-eur", true, true);
	const transition = (type: string) => tab.dispatchEvent(Object.assign(new Event(type), { persisted: true }));
	transition("pagehide");
	document.cookie = sessionCookie("A", 2);
	transition("pageshow");
	expect(body.hidden).toBe(false);
	expect(location.replace).not.toHaveBeenCalled();
	transition("pagehide");
	document.cookie = sessionCookie(next);
	transition("pageshow");
	expect(body.hidden).toBe(true);
	expect(location.replace).toHaveBeenCalledWith("/sk");
	stop();
});

it.each(["", "B"])("rechecks a visible account on focus after a missed change to %j", (next) => {
	const { tab, location, body } = browser();
	document.cookie = sessionCookie("A");
	Object.defineProperty(tab, "localStorage", {
		value: {
			getItem: () => null,
			setItem: () => {
				throw new DOMException("full", "QuotaExceededError");
			},
		},
	});
	const stopMenu = watchForSessionChange("de-eur");
	const stopAccount = watchForSessionChange("de-eur", true, true);
	document.cookie = sessionCookie("A", 2);
	tab.dispatchEvent(new Event("focus"));
	expect(location.replace).not.toHaveBeenCalled();
	expect(location.reload).not.toHaveBeenCalled();
	expect(body.hidden).toBe(false);
	document.cookie = sessionCookie(next);
	tab.dispatchEvent(new Event("focus"));
	expect(body.hidden).toBe(true);
	tab.dispatchEvent(new Event("focus"));
	document.dispatchEvent(new Event("visibilitychange"));
	expect(location.replace).toHaveBeenCalledOnce();
	expect(location.replace).toHaveBeenCalledWith("/de");
	expect(location.reload).not.toHaveBeenCalled();
	stopAccount();
	stopMenu();
});

it("removes account return checks while the public header is still mounted", () => {
	const { tab, location, body } = browser();
	document.cookie = sessionCookie("A");
	const stopMenu = watchForSessionChange("sk-eur");
	const stopAccount = watchForSessionChange("sk-eur", true, true);
	stopAccount();
	document.cookie = "";
	tab.dispatchEvent(new Event("focus"));
	document.dispatchEvent(new Event("visibilitychange"));
	expect(location.replace).not.toHaveBeenCalled();
	expect(location.reload).not.toHaveBeenCalled();
	expect(body.hidden).toBe(false);
	stopMenu();
});

it("keeps a frozen account masked even if focus precedes pageshow", () => {
	const { tab, location, body } = browser();
	document.cookie = sessionCookie("A");
	const stop = watchForSessionChange("sk-eur", true, true);
	tab.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
	tab.dispatchEvent(new Event("focus"));
	expect(body.hidden).toBe(true);
	expect(location.reload).not.toHaveBeenCalled();
	tab.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
	expect(body.hidden).toBe(false);
	stop();
});
