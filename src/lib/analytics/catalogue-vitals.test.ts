import { afterEach, expect, it, vi } from "vitest";
import { CONSENT_MAX_AGE_MS } from "@/lib/consent/stored-consent";
import { mayMeasureCatalogue, reportCatalogueVital } from "./catalogue-vitals";

const metric = {
	name: "LCP",
	value: 1389.7,
	navigationType: "navigate",
	entries: [{ url: "private", element: "name" }],
	id: "secret",
};
function browser(page = "category") {
	const dataLayer: unknown[] = [];
	const href = "https://shop.invalid/sk/abc?query=private";
	const localStorage = {
		getItem: vi.fn<() => string | null>(() =>
			JSON.stringify({ ts: Date.now(), v: 1, consent: { analytics_storage: "granted" } }),
		),
	};
	vi.stubGlobal("window", { localStorage, dataLayer, innerWidth: 390 });
	vi.stubGlobal("performance", { getEntriesByType: () => [{ name: href }] });
	vi.stubGlobal("location", { href });
	vi.stubGlobal("document", { querySelector: () => ({ getAttribute: () => page }) });
	return { localStorage, dataLayer };
}
afterEach(() => {
	vi.unstubAllGlobals();
});

it("limits the payload to page type, viewport and a single rounded measurement", () => {
	const { dataLayer } = browser();
	reportCatalogueVital(metric);
	expect(dataLayer).toEqual([
		{
			event: "maky_web_vital",
			page_type: "category",
			viewport_group: "narrow",
			metric_name: "LCP",
			metric_value: 1390,
		},
	]);
});
it("keeps layout shift unitless and checks consent again for late metrics", () => {
	const { localStorage, dataLayer } = browser("product");
	reportCatalogueVital({ ...metric, name: "CLS", value: 0.02175, navigationType: "reload" });
	localStorage.getItem.mockReturnValue(null);
	reportCatalogueVital(metric);
	expect(dataLayer).toHaveLength(1);
	expect(dataLayer[0]).toMatchObject({ metric_value: 0.022, page_type: "product" });
});
it("skips missing, denied, expired and unreadable consent", () => {
	const { localStorage, dataLayer } = browser();
	for (const value of [
		null,
		"?",
		JSON.stringify({ ts: Date.now(), consent: { analytics_storage: "denied" } }),
		JSON.stringify({ ts: Date.now() - CONSENT_MAX_AGE_MS, consent: { analytics_storage: "granted" } }),
	]) {
		localStorage.getItem.mockReturnValue(value);
		expect(mayMeasureCatalogue()).toBeNull();
		reportCatalogueVital(metric);
	}
	localStorage.getItem.mockImplementation(() => {
		throw Error("blocked");
	});
	reportCatalogueVital(metric);
	expect(dataLayer).toEqual([]);
});
it("ignores soft navigation, another page, invalid metrics and non-catalogue pages", () => {
	const { dataLayer } = browser();
	reportCatalogueVital({ ...metric, navigationType: "back-forward-cache" });
	reportCatalogueVital({ ...metric, name: "private" });
	reportCatalogueVital({ ...metric, value: NaN });
	vi.stubGlobal("location", { href: "https://shop.invalid/sk/other" });
	reportCatalogueVital(metric);
	expect(dataLayer).toEqual([]);
	const other = browser("account");
	reportCatalogueVital(metric);
	expect(other.dataLayer).toEqual([]);
});
