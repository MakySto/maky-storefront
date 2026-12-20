import { signOutSession } from "@/lib/auth/bff-server";

/** Only the storefront's explicit same-origin POST may end this browser's session. */
export async function POST(request: Request) {
	const site = request.headers.get("sec-fetch-site");
	const origin = request.headers.get("origin");
	if (
		request.headers.get("x-maky-logout") !== "1" ||
		(site && site !== "same-origin") ||
		(origin && !URL.canParse(origin)) ||
		(origin && new URL(origin).host !== request.headers.get("host"))
	) {
		return new Response(null, { status: 403 });
	}

	await signOutSession();
	// A full page navigation follows. A Server Action would also stream the
	// previous page after changing cookies, which WebKit cancels on navigation.
	return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
