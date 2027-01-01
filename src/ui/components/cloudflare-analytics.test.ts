import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { cloudflareAnalyticsScript } from "./cloudflare-analytics";

const SHOP = "https://maky.store";
const RUM = "https://cloudflareinsights.com/cdn-cgi/rum";

/** Runs the string the page inlines. `scripts/sandbox/cloudflare-analytics.mjs` does the same in a browser. */
function open(path: string, referrer = "") {
	const location = new URL(path, SHOP);
	const loaded: Record<string, string>[] = [];
	const sent = vi.fn((_url: string) => true);
	const history = {
		pushState: (_state: unknown, _title: string, url: string) => {
			location.href = new URL(url, location.href).href;
		},
		replaceState: () => {},
	};
	const sandbox: Record<string, unknown> = {
		location,
		history,
		Response,
		navigator: { sendBeacon: sent },
		XMLHttpRequest: class {
			open() {}
			send() {
				sent((this as { makyUrl?: string }).makyUrl!);
			}
		},
		fetch: async (url: string) => sent(url),
		addEventListener: () => {},
		document: {
			referrer,
			readyState: "complete",
			body: { appendChild: (script: Record<string, string>) => loaded.push(script) },
			createElement: (tag: string) =>
				tag === "a"
					? new URL(SHOP)
					: {
							setAttribute(this: Record<string, string>, name: string, value: string) {
								this[name] = value;
							},
						},
		},
	};
	sandbox.window = sandbox;
	vm.runInNewContext(cloudflareAnalyticsScript("t0ken"), sandbox);
	const report = (to = RUM) => {
		sent.mockClear();
		vm.runInNewContext(
			"navigator.sendBeacon(to); fetch(to); var x = new XMLHttpRequest(); x.open('POST', to); x.send();",
			Object.assign(sandbox, { to }),
		);
		return sent.mock.calls.length;
	};
	return { loaded, report, go: (path: string) => history.pushState(null, "", SHOP + path) };
}

describe("Cloudflare Web Analytics", () => {
	it("measures the public pages", () => {
		for (const path of [
			"/",
			"/sk",
			"/sk/kontakt",
			"/sk/hodnotenie-obchodu",
			"/sk/products?page=2",
			"/de/marken",
		]) {
			const page = open(path, `${SHOP}/sk`);
			expect(page.loaded, path).toHaveLength(1);
			expect(JSON.parse(page.loaded[0]!["data-cf-beacon"]!)).toEqual({ token: "t0ken" });
			expect(page.report(), path).toBe(3);
		}
	});

	it("never loads on a page that belongs to one customer, nor on the one after it", () => {
		for (const path of [
			"/sk/account",
			"/sk/account/orders/4821",
			"/us/login?email=a%40b.example&token=x",
			"/checkout?checkout=abc",
			"/checkout/complete",
			"/sk/hodnotenie/odhlasenie",
			"/sk/otazka",
			"/sk/odstupenie-od-zmluvy/stav",
			"/at/ruecktrittsrecht",
			"/ca/withdrawal",
			"/sk?token=abc",
		]) {
			expect(open(path).loaded, path).toEqual([]);
			expect(open("/sk", SHOP + path).loaded, `after ${path}`).toEqual([]);
		}
	});

	it("is silent from the first such page on, and lets everything else through", () => {
		const page = open("/sk");
		page.go("/sk/account/orders/4821");
		expect(page.report()).toBe(0);
		expect(page.report(`${SHOP}/api/vehicles`)).toBe(3);
		page.go("/sk/kontakt");
		expect(page.report()).toBe(0);
	});
});
