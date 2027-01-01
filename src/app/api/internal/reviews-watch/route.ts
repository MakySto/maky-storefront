import { revalidateTag } from "next/cache";
import { type NextRequest } from "next/server";
import { INTERNAL_TOKEN_HEADER, isInternalLoopbackToken } from "@/lib/internal-token";
import { compareBases, whatChanged } from "@/lib/reviews/watch";

/**
 * The minute's work of `lib/reviews/watch.ts`, asked for by this very process (`watch-timer.ts`). Anybody else
 * gets a plain 404. It answers with counts alone.
 */
const NO_STORE = { "cache-control": "private, no-store" } as const;

export async function POST(request: NextRequest) {
	if (!isInternalLoopbackToken(request.headers.get(INTERNAL_TOKEN_HEADER))) {
		return new Response(null, { status: 404, headers: NO_STORE });
	}
	const { tags, remember } = await whatChanged();
	// Gone at once, never one last time: a review may have been taken back.
	for (const tag of tags) revalidateTag(tag, { expire: 0 });
	remember();
	const outdated = await compareBases().catch(() => {
		console.error("[reviews-watch] the rows could not be compared");
		return 0;
	});
	if (tags.length + outdated > 0) {
		console.log("[reviews-watch]", JSON.stringify({ dropped: tags.length, outdated }));
	}
	return Response.json({ dropped: tags.length, outdated }, { headers: NO_STORE });
}
