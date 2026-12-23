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
import { fitVersionOf } from "./fit-basis";
import { type ReviewsMarket } from "./markets";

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

/** The first page of one subject. One read per request, whoever on the page needs it. */
export const firstReviews = cache(
	async (market: ReviewsMarket, subject: string): Promise<Fresh<PublicReviews>> =>
		fresh(await readPublicReviews({ market: market.code, subject, limit: PAGE_SIZE })),
);

export const reviewsPage = async (query: ReviewsQuery): Promise<Fresh<PublicReviews>> =>
	fresh(await readPublicReviews({ limit: PAGE_SIZE, ...query }));

export type ShopNumbers = Extract<PublicShop, { enabled: true }>;

/** `null` inside `ok` means that the shop rating is switched off. */
export const shopNumbers = cache(async (market: ReviewsMarket): Promise<Fresh<ShopNumbers | null>> => {
	const outcome = await readPublicShop(market.code);
	if (outcome.status !== "ok") return UNAVAILABLE;
	return { status: "ok", value: outcome.value.enabled ? outcome.value : null };
});

const QUESTIONS_PER_READ = 50;
const QUESTIONS_AT_MOST = 200;

/** Reported once per process: the CMS then hides the answer itself and gives it back to a person. */
const reported = new Set<string>();

/**
 * Every answered question of one variant whose answer still holds. An answer about fit was written against
 * certain fitment rows. When those have changed, or cannot be read right now, we do not repeat it: a pair
 * without a valid answer of ours is not shown at all.
 */
export const validQuestions = cache(
	async (
		market: ReviewsMarket,
		productId: string,
		variantId: string,
	): Promise<Fresh<readonly PublicQuestion[]>> => {
		const subject = `variant:${variantId}`;
		const pairs: PublicQuestion[] = [];
		for (let offset = 0; offset < QUESTIONS_AT_MOST; offset += QUESTIONS_PER_READ) {
			const page = await readPublicQuestions({
				market: market.code,
				subject,
				limit: QUESTIONS_PER_READ,
				offset,
			});
			if (page.status !== "ok") return UNAVAILABLE;
			pairs.push(...page.value.questions);
			if (pairs.length >= page.value.total || !page.value.questions.length) break;
		}
		if (!pairs.some(({ answers }) => answers.some(({ basis }) => basis)))
			return { status: "ok", value: pairs };

		const version = await fitVersionOf({ productId, variantId });
		const key = `${variantId}|${version}`;
		const outdated = pairs.some(({ answers }) =>
			answers.some(({ basis }) => basis && basis.version !== version),
		);
		if (outdated && version && !reported.has(key)) {
			reported.add(key);
			after(async () => {
				const told = await reviewsCommand("questions/basis-changed", { basisVersion: version, variantId });
				if (told.status !== "ok") reported.delete(key);
			});
		}
		return {
			status: "ok",
			value: pairs.flatMap((pair) => {
				const answers = pair.answers.filter(({ basis }) => !basis || basis.version === version);
				return answers.some(({ by }) => by === "maky") ? [{ ...pair, answers }] : [];
			}),
		};
	},
);
