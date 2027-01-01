import { isMarketCode, type MarketCode } from "@/lib/cms/markets";
import { cmsGlobalTag } from "@/lib/cms/cache-tags";

/**
 * Cache tags of the reviews. Only two things are ever cached: the switches of a market and the bare numbers
 * of one subject. No text, photo or name enters a cache, so there is none to clean when somebody takes a
 * review back.
 */

/** The CMS global that holds the switches; its own change event carries this tag. */
export const REVIEW_SETTINGS_TAG = cmsGlobalTag("review-settings") as string;

/** On every cached number; dropped when an event does not say whose numbers changed. */
export const REVIEW_NUMBERS_TAG = "cms:reviews";

/**
 * The event of the CMS drops a number at once (`expiresAtOnce`). This is for an event that got lost: after ten
 * minutes the next visitor makes the number new, and none older than twenty is ever shown to anybody.
 */
export const NUMBERS_LIFE = { stale: 300, revalidate: 600, expire: 1_200 } as const;

const SUBJECT = /^(?:shop|variant:[A-Za-z0-9+/_=-]{4,120}|part:[0-9a-f]{32})$/;

export const isReviewSubject = (value: unknown): value is string =>
	typeof value === "string" && SUBJECT.test(value);

export const reviewSubjectTag = (market: MarketCode, subject: string): string =>
	`${REVIEW_NUMBERS_TAG}:${market}:${subject}`;

/** The list a market's "best rated" order is made of. Any vote in the market can change it. */
export const reviewOrderTag = (market: MarketCode): string => `${REVIEW_NUMBERS_TAG}:${market}:rated`;

/** The tags one event of the CMS invalidates. An event that cannot be read invalidates every number. */
export function reviewEventTags(scope: unknown): string[] {
	const { market, subjects, questions } = (scope ?? {}) as Record<string, unknown>;
	const named = [subjects, questions].flatMap((list) => (Array.isArray(list) ? list : [null]));
	return isMarketCode(market) && named.length > 0 && named.every(isReviewSubject)
		? [
				...new Set(named.map((subject) => reviewSubjectTag(market, subject))),
				...(Array.isArray(subjects) && subjects.length > 0 ? [reviewOrderTag(market)] : []),
			]
		: [REVIEW_NUMBERS_TAG];
}

/**
 * Ratings and their switches never go stale-while-revalidate like a page does: a review somebody took back, or
 * a part somebody switched off, has to be gone from the very next answer, so that visitor waits for a fresh one.
 */
export const expiresAtOnce = (tag: string): boolean =>
	tag === REVIEW_SETTINGS_TAG || tag === REVIEW_NUMBERS_TAG || tag.startsWith(`${REVIEW_NUMBERS_TAG}:`);
