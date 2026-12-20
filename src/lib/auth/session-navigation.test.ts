import { afterEach, expect, it, vi } from "vitest";
import { logout } from "@/app/actions";
import { logoutToHome, watchForSessionChange } from "./session-navigation";

vi.mock("@/app/actions", () => ({ logout: vi.fn() }));

function browser() {
	const location = { replace: vi.fn(), reload: vi.fn() };
	const body = { hidden: false };
	const tab = Object.assign(new EventTarget(), { location, localStorage });
	vi.stubGlobal("window", tab);
	vi.stubGlobal("document", { body });
	return { location, body, tab };
}

afterEach(() => {
	vi.unstubAllGlobals();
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
