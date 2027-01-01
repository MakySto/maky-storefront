/** The pages of ratings and questions, below the market. The first two stand in e-mails already sent. */
export const REVIEW_ROUTES = {
	write: "/hodnotenie",
	question: "/otazka",
	unsubscribe: "/hodnotenie/odhlasenie",
	photo: "/hodnotenie/fotka",
	shop: "/hodnotenie-obchodu",
	rules: "/ako-overujeme-hodnotenia",
	account: "/account/hodnotenia",
	accountOrder: (number: string) => `/account/hodnotenia/${number}`,
} as const;

/** The parts of a product page a link can point at. The CMS writes `#otazky` into e-mails. */
export const REVIEW_ANCHORS = { own: "hodnotenia", parts: "priecniky", questions: "otazky" } as const;

/** Public reads of the browser: more posts, another filter. */
export const REVIEW_LIST_API = "/api/reviews/list";
export const photoSrc = (id: string, size?: "thumb"): string =>
	`/api/reviews/media/${id}${size ? `?size=${size}` : ""}`;
