export interface Suggestion {
	kind?: "vehicle";
	label: string;
	href: string;
}
function isSuggestion(item: unknown): item is Suggestion {
	return (
		typeof item === "object" &&
		item !== null &&
		"label" in item &&
		typeof item.label === "string" &&
		"href" in item &&
		typeof item.href === "string" &&
		/^\/[a-z]{2}\//.test(item.href)
	);
}

// This private, uncached endpoint only looks at a warm local index. Slow
// typing can issue more lookups, but they must never start a Saleor search.
export function requestSuggestions(
	key: string,
	immediate: boolean,
	accept: (products: Suggestion[]) => void,
) {
	const controller = new AbortController();
	const timer = setTimeout(
		async () => {
			try {
				const response = await fetch("/api/search/suggestions?" + key, { signal: controller.signal });
				if (!response.ok || controller.signal.aborted) return;
				const products: unknown = await response.json();
				if (!controller.signal.aborted && Array.isArray(products)) accept(products.filter(isSuggestion));
			} catch {
				// Closing the panel cancels the request. The GET form remains available on errors.
			}
		},
		immediate ? 0 : 160,
	);
	return () => {
		clearTimeout(timer);
		controller.abort();
	};
}
