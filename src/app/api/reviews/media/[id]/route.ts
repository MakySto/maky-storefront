import { readPublicPhoto } from "@/lib/reviews/client";
import { limited } from "@/lib/reviews/command";
import { reviewMarketSlugs } from "@/lib/reviews/market-list";

/**
 * One approved photo of a customer. The CMS answers only for a photo that is public at this moment, so every
 * view asks it again and no cache on the way may keep a copy: a photo somebody took back has to be gone.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const missing = () =>
	new Response(null, { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (!UUID.test(id) || !reviewMarketSlugs().length || (await limited("read"))) return missing();
	const size = new URL(request.url).searchParams.get("size") === "thumb" ? "thumb" : "full";
	const photo = await readPublicPhoto(id, size);
	if (!photo) return missing();
	return new Response(photo.body, {
		headers: {
			"Cache-Control": "private, no-store",
			"Content-Type": "image/webp",
			"Content-Security-Policy": "default-src 'none'",
			"X-Content-Type-Options": "nosniff",
			"X-Robots-Tag": "noindex",
		},
	});
}
