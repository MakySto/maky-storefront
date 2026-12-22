import { connection } from "next/server";

import { vehicleMediaFile } from "@/lib/vehicle-media/files";

/**
 * `/vehicle-media/<market>/<file>`: an approved picture of a vehicle, from the shop's own address.
 *
 * Every request is answered by the list in use (`lib/vehicle-media/files.ts`), so a withdrawn picture stops being
 * handed out as soon as this process has the list that withdraws it. What was handed out before may live on for as
 * long as the header below allows: five minutes in the CDN, where it can also be purged, and a day in a browser,
 * where nobody can reach it. A refusal is not stored anywhere.
 *
 * `noindex`: an image search would keep its own copy past a withdrawal.
 */
const REFUSED = { "cache-control": "no-store", "x-robots-tag": "noindex" } as const;

export async function GET(
	_request: Request,
	context: { params: Promise<{ market: string; file: string }> },
): Promise<Response> {
	await connection();
	const { market, file } = await context.params;
	const found = await vehicleMediaFile(market, file);
	if (found.kind === "refused") return new Response("Not Found", { status: 404, headers: REFUSED });
	if (found.kind === "unavailable")
		return new Response("Unavailable", { status: 503, headers: { ...REFUSED, "retry-after": "60" } });
	return new Response(found.bytes, {
		headers: {
			"content-type": `image/${found.variant.format}`,
			"content-length": String(found.bytes.byteLength),
			"cache-control": "public, max-age=86400, s-maxage=300",
			"x-content-type-options": "nosniff",
			"x-robots-tag": "noindex",
		},
	});
}
