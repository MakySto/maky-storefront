import { NextResponse, type NextRequest } from "next/server";

/**
 * The shop offers its pictures in seven widths (`IMAGE_SIZES` and `DEVICE_SIZES` in `next.config.js`). These are
 * Next's other default widths, which it offered until 2027, and the width that replaced each. Google Images and a
 * page left open over a deploy still hold addresses with them, and the optimizer answers 400 to a width it does not
 * know. Permanent, so a search engine moves the picture to its new address.
 *
 * In the proxy because Next keeps every `redirects()` rule of `next.config.js` away from `/_next/`: such a rule is
 * accepted, built and never applied (16.5.3, tried on a production build). The proxy's matcher lets in only
 * an address with one of these widths, so no other picture passes through it.
 */
const RETIRED_IMAGE_WIDTHS = new Map([
	["32", "64"],
	["48", "64"],
	["96", "128"],
	["750", "1200"],
	["828", "1200"],
	["1080", "1200"],
	["2048", "1920"],
	["3840", "1920"],
]);

export function retiredImageWidthRedirect(request: NextRequest): NextResponse | null {
	if (request.nextUrl.pathname !== "/_next/image") return null;
	const width = RETIRED_IMAGE_WIDTHS.get(request.nextUrl.searchParams.get("w") ?? "");
	if (!width) return null;
	const url = request.nextUrl.clone();
	url.searchParams.set("w", width);
	return NextResponse.redirect(url, 308);
}
