import { unsubscribe } from "@/lib/reviews/actions/access";

/**
 * One-click unsubscribe of a mail program (RFC 8058): it sends a POST with this body and shows its own
 * confirmation. A GET, which a scanner of links makes, changes nothing: the link for people leads to a page
 * with a button.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
	const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
	const form = await request.formData().catch(() => null);
	if (form?.get("List-Unsubscribe") !== "One-Click") return new Response(null, { status: 400, headers });
	const result = await unsubscribe((await params).token);
	const status = result.ok
		? 200
		: result.code === "TOO_MANY_REQUESTS"
			? 429
			: result.code === "UNAVAILABLE"
				? 503
				: 400;
	return new Response(null, { status, headers });
}
