import { limited } from "@/lib/reviews/command";
import { marketWith } from "@/lib/reviews/settings";

/**
 * Whether the checkout may show the box about an e-mail after the delivery, and with which words.
 *
 * The page asks for it after it is on the screen, and not through a server action: those wait for each other, so
 * a slow CMS would hold up saving the address. No answer means no box.
 */
const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export async function GET(request: Request) {
	const channel = new URL(request.url).searchParams.get("channel") ?? "";
	if (await limited("read")) return Response.json(null, { status: 429, headers: HEADERS });
	const market = await marketWith(channel, "invitations");
	return Response.json(market?.copy.checkout ?? null, { headers: HEADERS });
}
