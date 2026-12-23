/**
 * The part of a link from an e-mail that stands behind "#". The CMS writes it (`webPaths` in
 * `contract/reviews-v1/operations.json`):
 *
 *   review       #<token>[.<line>[.<stars>]]    token 64 hex digits, line one URL component, stars 1 to 5
 *   question     #<token>
 *   unsubscribe  #<token>                       the token has one dot of its own
 *
 * The line is a Saleor id (base64, so it can end in `=` or `==`) and the mail template writes it through
 * `encodeURIComponent`: `==` arrives as `%3D%3D`. It is decoded here exactly once, after the fragment has been cut
 * into its parts, so a dot cannot end up inside a part and a `+` stays a plus. Whatever is not exactly one of the
 * forms above is `invalid`, and never a link to some other purchase.
 *
 * Pure, so the same function is tested with the strings the real template produces.
 */

export type LinkPurpose = "review" | "question" | "unsubscribe";

export type LinkFragment =
	| { readonly status: "none" }
	| { readonly status: "invalid"; readonly reason: LinkProblem }
	| {
			readonly status: "ok";
			readonly token: string;
			/** The decoded id of the order line the link is about, `null` for a link of the whole purchase. */
			readonly line: string | null;
			readonly stars: 1 | 2 | 3 | 4 | 5 | null;
	  };

export type LinkProblem = "too-long" | "token" | "parts" | "line" | "encoding" | "double-encoding" | "stars";

const MAX_FRAGMENT = 400;
const MAX_LINE = 200;
const REVIEW_TOKEN = /^[0-9a-f]{64}$/;
const UNSUBSCRIBE_TOKEN = /^[0-9A-Za-z_-]{1,64}(?:\.[0-9A-Za-z_-]{1,64})?$/;
/** What `encodeURIComponent` leaves alone, a percent escape, and the three characters of base64 a person may paste raw. */
const LINE_PART = /^(?:[A-Za-z0-9\-_~!*'()+/=]|%[0-9A-Fa-f]{2})+$/;
/** An id of Saleor: base64 of `OrderLine:<number>`, or its url-safe form. */
const LINE_ID = /^[A-Za-z0-9+/_-]{4,}={0,2}$/;

const invalid = (reason: LinkProblem): LinkFragment => ({ status: "invalid", reason });

export function parseLinkFragment(raw: string, purpose: LinkPurpose): LinkFragment {
	const fragment = raw.startsWith("#") ? raw.slice(1) : raw;
	if (!fragment) return { status: "none" };
	if (fragment.length > MAX_FRAGMENT) return invalid("too-long");

	if (purpose === "unsubscribe") {
		return UNSUBSCRIBE_TOKEN.test(fragment)
			? { status: "ok", token: fragment, line: null, stars: null }
			: invalid("token");
	}

	const parts = fragment.split(".");
	if (parts.length > (purpose === "review" ? 3 : 1)) return invalid("parts");
	const [token, linePart, starsPart] = parts as [string, string | undefined, string | undefined];
	if (!REVIEW_TOKEN.test(token)) return invalid("token");
	if (linePart === undefined) return { status: "ok", token, line: null, stars: null };

	if (!LINE_PART.test(linePart)) return invalid(/%/.test(linePart) ? "encoding" : "line");
	let line: string;
	try {
		line = decodeURIComponent(linePart);
	} catch {
		return invalid("encoding");
	}
	// `%253D` is `%3D` after one decoding. An id never holds a percent sign, so it was encoded twice.
	if (line.includes("%")) return invalid("double-encoding");
	if (line.length > MAX_LINE || !LINE_ID.test(line)) return invalid("line");

	if (starsPart === undefined) return { status: "ok", token, line, stars: null };
	if (!/^[1-5]$/.test(starsPart)) return invalid("stars");
	return { status: "ok", token, line, stars: Number(starsPart) as 1 | 2 | 3 | 4 | 5 };
}
