import { SALEOR_SLUGS } from "@/lib/channel-map";
import { productHref } from "@/lib/product-url";
import { rackSuggestions } from "@/lib/search/rack-suggestions";
import { searchShelf } from "@/lib/search/shelf-index";
import { peekShelfIndex } from "@/lib/search/shelf-source";

/**
 * The same localized index as /search, only when already warm. No Saleor request
 * per keystroke. A car in use is private to the shopper. Prices, stock and the codes
 * the index matches against do not belong in this response.
 */
export async function GET(request: Request) {
	const params = new URL(request.url).searchParams;
	const channel = params.get("channel") ?? "";
	const query = params.get("q")?.trim() ?? "";
	const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };
	if (!SALEOR_SLUGS.has(channel) || query.length < 3 || query.length > 64) {
		return Response.json([], { headers });
	}
	const index = peekShelfIndex(channel);
	if (!index) return Response.json([], { headers });

	const products = searchShelf(index, query)
		.hits.slice(0, 3)
		.flatMap(({ doc }) => (doc.slug ? [{ label: doc.name, href: productHref(channel, doc.slug) }] : []));
	// A missing vehicle catalogue must not hide normal product suggestions.
	const vehicles = await rackSuggestions(channel, query, index).catch(() => []);
	return Response.json([...vehicles.map((item) => ({ ...item, kind: "vehicle" })), ...products], { headers });
}
