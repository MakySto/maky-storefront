/**
 * The part of a link from an e-mail that stands behind "#". The CMS writes it (`webPaths` in
 * `contract/reviews-v1/operations.json`):
 *
 *   review       #<token>[.<line>[.<stars>]]    token 64 hex digits, line one URL component, stars 1 to 5
 *   question     #<token>
 *   unsubscribe  #<token>                       the token has one dot of its own
 *
 * The line is a Saleor id (base64, so it can end in `=` or `==`) and the mail template writes it through
 * `encodeURIComponent`: `==` arrives as `%3D%3D`. The raw text is cut at the dots first and the line is decoded
 * exactly once, so a dot cannot end up inside a part and a `+` stays a plus.
 *
 * A readable token with anything wrong behind it still opens the whole purchase of that token, with no product
 * and no stars chosen (`contract/reviews-v1/vectors/mail-links.json`). Without a readable token it is `invalid`, and
 * the page offers a new link. Whose purchase it is, and whether the line belongs to it, only the CMS says.
 */

export type LinkPurpose = "review" | "question" | "unsubscribe";

export type LinkFragment =
	| { readonly status: "none" }
	| { readonly status: "invalid" }
	| {
			readonly status: "ok";
			readonly token: string;
			/** The decoded id of the order line the link is about, `null` for a link of the whole purchase. */
			readonly line: string | null;
			readonly stars: 1 | 2 | 3 | 4 | 5 | null;
	  };

const MAX_FRAGMENT = 1_000;
const MAX_LINE = 200;
const REVIEW_TOKEN = /^[0-9a-f]{64}$/;
const UNSUBSCRIBE_TOKEN = /^[0-9A-Za-z_-]{1,64}(?:\.[0-9A-Za-z_-]{1,64})?$/;
/** An id of Saleor: base64 of `OrderLine:<number>`, or its url-safe form. No percent sign, so none encoded twice. */
const LINE_ID = /^[A-Za-z0-9+/_-]{4,}={0,2}$/;

const INVALID = { status: "invalid" } as const;

function lineOf(part: string): string | null {
	try {
		const line = decodeURIComponent(part);
		return line.length <= MAX_LINE && LINE_ID.test(line) ? line : null;
	} catch {
		return null;
	}
}

export function parseLinkFragment(raw: string, purpose: LinkPurpose): LinkFragment {
	const fragment = raw.startsWith("#") ? raw.slice(1) : raw;
	if (!fragment) return { status: "none" };
	if (fragment.length > MAX_FRAGMENT) return INVALID;
	const opens = (token: string, line: string | null = null, stars: string | null = null): LinkFragment => ({
		status: "ok",
		token,
		line,
		stars: stars === null ? null : (Number(stars) as 1 | 2 | 3 | 4 | 5),
	});

	if (purpose === "unsubscribe") return UNSUBSCRIBE_TOKEN.test(fragment) ? opens(fragment) : INVALID;
	const [token, linePart, stars, ...rest] = fragment.split(".") as [string, ...string[]];
	if (!REVIEW_TOKEN.test(token)) return INVALID;
	if (purpose === "question" || linePart === undefined || rest.length > 0) return opens(token);
	if (stars !== undefined && !/^[1-5]$/.test(stars)) return opens(token);
	const line = lineOf(linePart);
	return line ? opens(token, line, stars) : opens(token);
}
