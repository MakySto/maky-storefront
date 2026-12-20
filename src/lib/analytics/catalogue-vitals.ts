import { readStoredConsent } from "@/lib/consent/stored-consent";

// Only a fresh document visit. A soft navigation can otherwise attribute a
// previous document's largest paint to an entirely different product or page.
export function mayMeasureCatalogue() {
	try {
		const page = document.querySelector("main h1[data-catalogue]")?.getAttribute("data-catalogue");
		if (page !== "category" && page !== "product") return null;
		const [navigation] = performance.getEntriesByType("navigation");
		if (!navigation || navigation.name.split("#")[0] !== location.href.split("#")[0]) return null;
		return readStoredConsent(window.localStorage)?.consent?.analytics_storage === "granted" ? page : null;
	} catch {
		return null;
	}
}

// Explicit allow-list. Do not copy metric entries, identifiers, element text,
// resource URLs, the current address or customer data to the data layer.
export function reportCatalogueVital(metric: { name: string; value: number; navigationType?: string }) {
	const { name, value, navigationType } = metric;
	if (navigationType !== "navigate" && navigationType !== "reload") return;
	if (!["LCP", "CLS", "INP", "FCP", "TTFB"].includes(name) || !Number.isFinite(value) || value < 0) return;
	const page = mayMeasureCatalogue();
	if (!page) return;
	try {
		const { dataLayer } = window as Window & { dataLayer?: unknown[] };
		dataLayer?.push({
			event: "maky_web_vital",
			page_type: page,
			viewport_group: window.innerWidth < 768 ? "narrow" : "wide",
			metric_name: name,
			metric_value: name === "CLS" ? Math.round(value * 1000) / 1000 : Math.round(value),
		});
	} catch {
		// An unavailable tag manager must never interrupt shopping.
	}
}
