import "server-only";
import { after } from "next/server";
import { cache } from "react";
import {
	readPublicQuestions,
	readPublicReviews,
	readPublicShop,
	reviewsCommand,
	type ReviewsOutcome,
	type ReviewsQuery,
} from "./client";
import { type PublicQuestion, type PublicReviews, type PublicShop } from "./contract/types.generated";
import { fitOf } from "./fit-basis";
import { type ReviewsMarket } from "./markets";
import { photoTicket } from "./photo-ticket";
import { capabilitiesOf, marketWith, reviewsState } from "./settings";

/**
 * Posts and answers, read from the CMS for every single view and kept nowhere. A page prints the numbers that
 * came with them, so what is written beside the stars and what stands in the list are always one state.
 */

export type Fresh<T> = { readonly status: "ok"; readonly value: T } | { readonly status: "unavailable" };

const UNAVAILABLE = { status: "unavailable" } as const;

const fresh = <T extends { enabled: boolean }>(outcome: ReviewsOutcome<T>): Fresh<T> =>
	outcome.status === "ok" ? { status: "ok", value: outcome.value } : UNAVAILABLE;

/** Posts of the first view; the rest comes with "Zobraziť ďalšie". */
export const PAGE_SIZE = 5;

/**
 * One page of posts. With photos switched off nothing of them leaves this function: no address, no description,
 * no number, and a filter by photos that an old page still sends is not passed on. With them on, a photo goes
 * out under an address that says what it belongs to.
 */
export async function reviewsPage(
	market: ReviewsMarket,
	{ photos, ...query }: Omit<ReviewsQuery, "market">,
): Promise<Fresh<PublicReviews>> {
	const photosOn = Boolean(await marketWith(market.slug, "photos"));
	const page = fresh(
		await readPublicReviews({
			limit: PAGE_SIZE,
			...query,
			market: market.code,
			photos: photosOn ? photos : null,
		}),
	);
	if (page.status !== "ok" || !page.value.enabled) return page;
	const reviews = page.value.reviews.map((review) => ({
		...review,
		photos: photosOn
			? review.photos.flatMap((photo) => {
					const id = photoTicket(photo.id, query.subject, market.slug);
					return id ? [{ ...photo, id }] : [];
				})
			: [],
	}));
	return { status: "ok", value: { ...page.value, reviews } };
}

/** The first page of one subject. One read per request, whoever on the page needs it. */
export const firstReviews = cache(
	(market: ReviewsMarket, subject: string): Promise<Fresh<PublicReviews>> => reviewsPage(market, { subject }),
);

export type ShopNumbers = Extract<PublicShop, { enabled: true }>;

/** `null` inside `ok` means that the shop rating is switched off. */
export const shopNumbers = cache(async (market: ReviewsMarket): Promise<Fresh<ShopNumbers | null>> => {
	const outcome = await readPublicShop(market.code);
	if (outcome.status !== "ok") return UNAVAILABLE;
	return { status: "ok", value: outcome.value.enabled ? outcome.value : null };
});

const QUESTIONS_PER_READ = 50;
/** Reads that run at once, once the first one has said how many there are. */
const READS_AT_ONCE = 4;
/** Far above what one variant can collect. It only stops a CMS that never ends its list. */
const QUESTIONS_AT_MOST = 5_000;

/** The whole list, so that the search in it and the number beside it never speak about a part. */
async function everyQuestion(market: ReviewsMarket, subject: string): Promise<PublicQuestion[] | null> {
	const read = (offset: number) =>
		readPublicQuestions({ market: market.code, subject, limit: QUESTIONS_PER_READ, offset });
	const first = await read(0);
	if (first.status !== "ok") return null;
	const pairs = new Map(first.value.questions.map((pair) => [pair.id, pair]));
	const total = Math.min(first.value.total, QUESTIONS_AT_MOST);
	const offsets = Array.from(
		{ length: Math.max(0, Math.ceil(total / QUESTIONS_PER_READ) - 1) },
		(_, index) => (index + 1) * QUESTIONS_PER_READ,
	);
	for (let index = 0; index < offsets.length; index += READS_AT_ONCE) {
		const pages = await Promise.all(offsets.slice(index, index + READS_AT_ONCE).map(read));
		for (const page of pages) {
			if (page.status !== "ok") return null;
			// A new answer moves the rest by one: the pair that comes twice stands on the page once.
			for (const pair of page.value.questions) pairs.set(pair.id, pair);
		}
	}
	return [...pairs.values()];
}

/** The pairs with the answers that may be shown. One without an answer of ours is not shown at all. */
const withOurAnswer = (
	pairs: readonly PublicQuestion[],
	may: (answer: PublicQuestion["answers"][number]) => boolean,
): PublicQuestion[] =>
	pairs.flatMap((pair) => {
		const answers = pair.answers.filter(may);
		return answers.some(({ by }) => by === "maky") ? [{ ...pair, answers }] : [];
	});

/** Reported once per process: the CMS then hides the answer itself and gives it back to a person. */
const reported = new Set<string>();

/**
 * Every answered question of one variant whose answer still holds. An answer about fit names one car and was
 * written against certain fitment rows. Without a car, without rows, or with rows that have changed since or
 * cannot be read right now, we do not repeat it: a pair without a valid answer of ours is not shown at all.
 */
export const validQuestions = cache(
	async (
		market: ReviewsMarket,
		productId: string,
		variantId: string,
	): Promise<Fresh<readonly PublicQuestion[]>> => {
		const every = await everyQuestion(market, `variant:${variantId}`);
		if (!every) return UNAVAILABLE;
		const { community, fit: fitOn } = capabilitiesOf(await reviewsState(market.slug));
		const pairs = withOurAnswer(
			every,
			(answer) => (answer.by === "maky" || community) && (answer.class !== "fit" || fitOn),
		);
		if (!pairs.some(({ answers }) => answers.some((answer) => answer.basis || answer.class === "fit")))
			return { status: "ok", value: pairs };

		const fit = await fitOf({ productId, variantId });
		const current = fit.state === "rows" ? fit.version : null;
		// Rows that are gone are news as well. Rows that could not be read are not.
		const outdated =
			fit.state !== "unavailable" &&
			pairs.some(({ answers }) => answers.some(({ basis }) => basis && basis.version !== current));
		const key = `${variantId}|${current}`;
		if (outdated && !reported.has(key)) {
			reported.add(key);
			after(async () => {
				const told = await reviewsCommand("questions/basis-changed", { basisVersion: current, variantId });
				if (told.status !== "ok") reported.delete(key);
			});
		}
		return {
			status: "ok",
			value: withOurAnswer(pairs, ({ basis, class: kind }) =>
				basis ? current !== null && Boolean(basis.vehicle) && basis.version === current : kind !== "fit",
			),
		};
	},
);
