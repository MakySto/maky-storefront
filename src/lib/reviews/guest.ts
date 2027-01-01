import "server-only";
import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { marketHref } from "@/lib/channel-map";
import { type ReviewsMarket } from "./markets";
import { REVIEW_ROUTES } from "./routes";

/**
 * A guest who opened a link from an e-mail and pressed the button holds a session of the CMS: two hours, for one
 * order or one question. It lives in a cookie no script can read, sent only to the page it is for, so the two
 * purposes cannot be swapped and no other part of the site ever receives it.
 */
export type GuestPurpose = "review" | "question";

const SESSION = /^[0-9a-f]{64}$/;
const NAME: Readonly<Record<GuestPurpose, string>> = {
	review: "maky-review-session",
	question: "maky-question-session",
};

const secure = (): boolean => process.env.NEXT_PUBLIC_STOREFRONT_URL?.startsWith("https") ?? false;

const pathOf = (market: ReviewsMarket, purpose: GuestPurpose): string =>
	marketHref(market.slug, purpose === "review" ? REVIEW_ROUTES.write : REVIEW_ROUTES.question);

export async function readGuestSession(purpose: GuestPurpose): Promise<string | null> {
	const value = (await cookies()).get(NAME[purpose])?.value;
	return value && SESSION.test(value) ? value : null;
}

export async function keepGuestSession(
	market: ReviewsMarket,
	purpose: GuestPurpose,
	{ session, expiresAt }: { session: string; expiresAt: string },
): Promise<void> {
	(await cookies()).set(NAME[purpose], session, {
		httpOnly: true,
		sameSite: "lax",
		secure: secure(),
		path: pathOf(market, purpose),
		expires: new Date(expiresAt),
	});
}

export async function dropGuestSession(market: ReviewsMarket, purpose: GuestPurpose): Promise<void> {
	(await cookies()).set(NAME[purpose], "", {
		httpOnly: true,
		sameSite: "lax",
		secure: secure(),
		path: pathOf(market, purpose),
		maxAge: 0,
	});
}

const VISITOR = "maky-visitor";
const HALF_A_YEAR = 180 * 24 * 60 * 60;

/**
 * A random id of this browser, made only when somebody uses "Pomohlo mi", reports a post or asks a question. It
 * lets them take their own vote back and keeps one browser at one vote; it is not used for anything else and
 * the CMS keeps only a digest of it.
 */
export async function visitorId(): Promise<string> {
	const jar = await cookies();
	const known = jar.get(VISITOR)?.value;
	if (known && /^[0-9a-f-]{36}$/.test(known)) return known;
	const fresh = randomUUID();
	jar.set(VISITOR, fresh, {
		httpOnly: true,
		sameSite: "lax",
		secure: secure(),
		path: "/",
		maxAge: HALF_A_YEAR,
	});
	return fresh;
}
