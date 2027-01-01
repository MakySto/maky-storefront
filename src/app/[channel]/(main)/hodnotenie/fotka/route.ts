import { actorFor, authorFor, type Door } from "@/lib/reviews/actor";
import { reviewsCommand } from "@/lib/reviews/client";
import { limited, resultOf } from "@/lib/reviews/command";
import { done, failure, type Result } from "@/lib/reviews/result";
import { sameOrigin } from "@/lib/reviews/same-origin";
import { allowed } from "@/lib/reviews/settings";

/**
 * One photo of a customer, on its way to the private storage of the CMS. A route of its own and not a server
 * action, because the actions accept one megabyte and a photo from a phone has more. It stands under the page
 * of the guest, so their session reaches it. Nothing is kept here, not even for a moment on the disk.
 */

const LARGEST = 8 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Uploaded = Result<{ readonly id: string; readonly preview: string }>;

const answer = (result: Uploaded) =>
	Response.json(result, { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

export async function POST(request: Request, { params }: { params: Promise<{ channel: string }> }) {
	// What Next checks for its actions, a route has to check itself.
	if (!sameOrigin(request.headers)) return new Response(null, { status: 403 });
	// Asked before a byte of the photo is read: a page may have been open since before photos were switched off.
	const { channel } = await params;
	const on = await allowed(channel, "photos");
	if (!on.ok) return answer(on);
	const held = await limited("upload");
	if (held) return answer(held);
	if (Number(request.headers.get("content-length") ?? 0) > LARGEST + 100_000) {
		return answer(failure("TOO_LARGE"));
	}
	const form = await request.formData().catch(() => null);
	const photo = form?.get("photo");
	if (!form || !(photo instanceof Blob) || form.get("rights") !== "yes") {
		return answer(failure("INVALID_REQUEST"));
	}
	if (photo.size > LARGEST) return answer(failure("TOO_LARGE"));

	const text = (name: string): string | null => {
		const value = form.get(name);
		return typeof value === "string" && value ? value : null;
	};
	const [choice, id, order] = [text("choice"), text("id"), text("order")];
	if (Boolean(choice) === Boolean(id) || (id && !UUID.test(id))) return answer(failure("INVALID_REQUEST"));
	const door: Door = form.has("order") ? { as: "account", order: order ?? undefined } : { as: "guest" };
	// The same switches as for the words of the rating it belongs to.
	const writing = await (id
		? allowed(channel, "editing")
		: allowed(channel, "submissions", ...(door.as === "guest" ? (["guests"] as const) : [])));
	if (!writing.ok) return answer(writing);
	// A photo of a new rating needs the purchase proved again; one of a rating already given only its author.
	const actor = await (choice ? actorFor(on.value, door) : authorFor(door));
	if (!actor.ok) return answer(actor);

	const result = resultOf(
		await reviewsCommand("media", {
			actor: actor.value,
			choice,
			id,
			data: Buffer.from(await photo.arrayBuffer()).toString("base64"),
			rights: true,
		}),
	);
	return answer(result.ok ? done(result.value.photo) : result);
}
