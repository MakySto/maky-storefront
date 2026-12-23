import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { answered, faulted, type CachedRead } from "@/lib/cache-fault";
import { type MarketCode } from "@/lib/cms/markets";
import { readPublicSummaries } from "./client";
import { type PublicSummaries, type Summary } from "./contract/types.generated";
import { REVIEW_NUMBERS_TAG, reviewSubjectTag } from "./tags";

export type SubjectNumbers = PublicSummaries["items"][number];

/**
 * The numbers of one product page: its own votes, the votes of the same bars elsewhere, and how many answered
 * questions it has. Cached, because almost every product has none and its page must not ask the CMS on every
 * view. What a page prints beside a text is read fresh together with that text (`public.ts`); these numbers
 * only decide whether there is anything to read, and stand on the cards of a listing.
 */
async function readNumbers(
	market: MarketCode,
	subject: string,
	component: string | null,
): Promise<CachedRead<SubjectNumbers>> {
	"use cache";
	cacheLife({ stale: 300, revalidate: 600, expire: 3600 });
	cacheTag(
		REVIEW_NUMBERS_TAG,
		...[subject, component].flatMap((each) => (each ? [reviewSubjectTag(market, each)] : [])),
	);
	const answer = await readPublicSummaries(market, [{ subject, component }]);
	const item = answer.status === "ok" ? answer.value.items[0] : undefined;
	return item ? answered(item) : faulted("[reviews] numbers unavailable");
}

/** `null` when the CMS did not answer, which is never the same as "no ratings". */
export async function numbersOf(
	market: MarketCode,
	subject: string,
	component: string | null,
): Promise<SubjectNumbers | null> {
	const read = await readNumbers(market, subject, component);
	return read.ok ? read.value : null;
}

const BATCH = 60;

/** The own numbers of a whole listing in one request per sixty cards; only rated subjects are in the answer. */
async function readCardNumbers(
	market: MarketCode,
	subjects: readonly string[],
): Promise<CachedRead<Readonly<Record<string, Summary>>>> {
	"use cache";
	cacheLife({ stale: 300, revalidate: 600, expire: 3600 });
	cacheTag(REVIEW_NUMBERS_TAG, ...subjects.map((subject) => reviewSubjectTag(market, subject)));
	const answer = await readPublicSummaries(
		market,
		subjects.map((subject) => ({ subject })),
	);
	return answer.status === "ok"
		? answered(
				Object.fromEntries(
					answer.value.items.flatMap(({ own, subject }) => (own.ratingCount > 0 ? [[subject, own]] : [])),
				),
			)
		: faulted("[reviews] card numbers unavailable");
}

export async function cardNumbersOf(
	market: MarketCode,
	subjects: readonly string[],
): Promise<Readonly<Record<string, Summary>>> {
	// Sorted, so the same shelf in another order is the same cache entry.
	const unique = [...new Set(subjects)].sort();
	const batches = Array.from({ length: Math.ceil(unique.length / BATCH) }, (_, index) =>
		unique.slice(index * BATCH, (index + 1) * BATCH),
	);
	const reads = await Promise.all(batches.map((batch) => readCardNumbers(market, batch)));
	// A batch that failed leaves its cards without stars; it does not make up a zero.
	return Object.assign({}, ...reads.map((read) => (read.ok ? read.value : {})));
}
