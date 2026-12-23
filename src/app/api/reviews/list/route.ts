import { limited } from "@/lib/reviews/command";
import { reviewsPage } from "@/lib/reviews/public";
import { marketWith } from "@/lib/reviews/settings";
import { isReviewSubject } from "@/lib/reviews/tags";

/**
 * More posts, or another filter, for the list on a page. The CMS decides what is public; this only passes the
 * question on for a market where reading is switched on, and nobody keeps the answer.
 */
const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

const SORTS = new Set(["newest", "helpful", "lowest", "highest"]);
const SHOP = "shop";

const refused = (status: number) => Response.json(null, { status, headers: HEADERS });

export async function GET(request: Request) {
	const query = new URL(request.url).searchParams;
	const subject = query.get("subject");
	if (!isReviewSubject(subject)) return refused(400);
	const market = await marketWith(
		query.get("channel") ?? "",
		subject === SHOP ? "shop" : subject.startsWith("part:") ? "parts" : "reading",
	);
	if (!market) return refused(404);
	const held = await limited("read");
	if (held) return refused(429);
	const stars = Number(query.get("stars"));
	const sort = query.get("sort") ?? "";
	const period = query.get("period");
	const page = await reviewsPage({
		market: market.code,
		subject,
		stars: Number.isInteger(stars) && stars >= 1 && stars <= 5 ? stars : null,
		photos: query.get("photos") === "1" ? 1 : null,
		vehicle: query.get("vehicle")?.slice(0, 120) || null,
		sort: SORTS.has(sort) ? sort : null,
		cursor: query.get("cursor")?.slice(0, 500) || null,
		period: subject === SHOP && (period === "current" || period === "older") ? period : null,
	});
	return page.status === "ok" && page.value.enabled
		? Response.json(page.value, { headers: HEADERS })
		: refused(503);
}
