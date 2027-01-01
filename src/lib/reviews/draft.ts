import { type Aspects, type Content, type OwnReview } from "./contract/types.generated";

/** One rating while it is being written. Plain data, so it can wait in the browser's tab. */
export interface RatingDraft {
	readonly stars: number | null;
	readonly text: string;
	readonly answers: Readonly<Record<string, string>>;
	readonly aspects: Aspects;
	readonly photos: readonly DraftPhoto[];
}

export interface DraftPhoto {
	readonly id: string;
	/** A small picture for the author, as a data address. Not kept in the tab's storage. */
	readonly preview: string | null;
}

export const EMPTY_DRAFT: RatingDraft = { stars: null, text: "", answers: {}, aspects: {}, photos: [] };

/** What is said about the author and the car once for everything on the page. */
export interface Byline {
	readonly signature: string;
	readonly vehicle: string;
}

export const LIMITS = { text: 5_000, signature: 40, vehicle: 80, help: 2_000, photos: 5 } as const;

/**
 * How long the CMS says a text is: whole characters after Unicode composition, so "ľ" and an emoji are one. The
 * browser's own `maxLength` counts an emoji twice and cuts a pasted text without a word.
 */
export const lengthOf = (text: string): number => Array.from(text.trim().normalize("NFC")).length;

const orNull = (value: string): string | null => value.trim() || null;

/** `null` without stars: there is nothing to send then. */
export function contentOf(draft: RatingDraft, byline: Byline | null, car: boolean): Content | null {
	if (!draft.stars) return null;
	const aspects = Object.fromEntries(Object.entries(draft.aspects).filter(([, stars]) => stars));
	return {
		stars: draft.stars,
		text: orNull(draft.text),
		signature: byline && orNull(byline.signature),
		vehicle: byline && car ? orNull(byline.vehicle) : null,
		answers: Object.keys(draft.answers).length ? draft.answers : null,
		aspects: Object.keys(aspects).length ? aspects : null,
		photos: draft.photos.length ? draft.photos.map(({ id }) => id) : null,
	};
}

/** A rating already given, back in the form it was written in. */
export const draftOf = (review: OwnReview): RatingDraft => ({
	stars: review.stars,
	text: review.text ?? "",
	answers: review.answers,
	aspects: review.aspects,
	photos: review.photos.map(({ id, preview }) => ({ id, preview })),
});

/** Something besides the stars, which other people would read. */
export const hasMore = (draft: RatingDraft): boolean =>
	Boolean(draft.text.trim() || draft.photos.length || Object.keys(draft.answers).length);

type Delivery = { readonly deliveredAt: string | null };

/**
 * Whether these ratings need the author's own word that the goods came, which is the rule of the CMS: a product
 * and its bars go by their line, the shop by the whole order, where one documented delivery is enough.
 */
export const needsReceipt = (
	kinds: readonly ("product" | "part" | "shop")[],
	line: Delivery | null,
	lines: readonly Delivery[],
): boolean =>
	kinds.some((kind) =>
		kind === "shop" ? lines.every(({ deliveredAt }) => !deliveredAt) : !line?.deliveredAt,
	);
