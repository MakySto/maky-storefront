import { readPublicPhoto } from "@/lib/reviews/client";
import { limited } from "@/lib/reviews/command";
import { readPhotoTicket } from "@/lib/reviews/photo-ticket";
import { allowed } from "@/lib/reviews/settings";

/**
 * One approved photo of a customer. The CMS answers only for a photo that is public at this moment, so every
 * view asks it again and no cache on the way may keep a copy: a photo somebody took back has to be gone. What
 * is switched off here is asked first (`photo-ticket.ts`), so an address copied earlier ends with the switch.
 */

const missing = () =>
	new Response(null, { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const claim = readPhotoTicket((await params).id);
	if (!claim || (await limited("read"))) return missing();
	if (!(await allowed(claim.market, ...claim.needs)).ok) return missing();
	const size = new URL(request.url).searchParams.get("size") === "thumb" ? "thumb" : "full";
	const photo = await readPublicPhoto(claim.id, size);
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
