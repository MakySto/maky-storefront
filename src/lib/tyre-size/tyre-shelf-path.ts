import { categoryBaseSlug } from "@/config/category-routes";
import { isTyreShelf } from "@/config/tyre-shelves";

/**
 * Is this public path the snow-chain shelf or one of its pages (`/sk/snehove-retaze`, `/sk/snehove-retaze/205-55-r16`,
 * `/cz/snehove-retezy/r16`)? Read from the address the browser shows, the market first and the shelf's segment in that
 * market second, so the header can tell where a tyre size means something without asking the server.
 *
 * Client-safe: `category-routes` is the same table the server routes by.
 */
export function isTyreShelfPath(pathname: string | null | undefined): boolean {
	if (!pathname) return false;
	const [, market, segment] = pathname.split("/");
	if (!market || !segment) return false;
	let decoded: string;
	try {
		decoded = decodeURIComponent(segment);
	} catch {
		return false;
	}
	return isTyreShelf(categoryBaseSlug(market, decoded));
}
