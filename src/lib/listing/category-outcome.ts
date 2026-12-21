import {
	CategoryOrderPageDocument,
	CategoryOverviewDocument,
	type CategoryOverviewQuery,
} from "@/gql/graphql";
import { getLocaleConfigByLocale } from "@/config/locale";
import { createKeptRead } from "@/lib/cache/kept-read";
import { executePublicGraphQL } from "@/lib/graphql";
import { isSourceLocale, resolveExactLocaleCategory } from "@/lib/saleor/exact-locale";
import { toOutcome, type ResourceOutcome, type UpstreamError } from "@/lib/saleor/resource-outcome";
import { lookupBySlug } from "@/lib/saleor/slug-lookup";
import { carrierOrder, hasCarrierPriority, type CarrierOrder } from "./carrier-order";
import { READ_ALL_LIMIT } from "./category-prices";

/**
 * The category itself, the read every category page and its metadata start from: the name, the texts and
 * how many products the category holds in the channel. The carrier shelves also need a compact
 * list of identities to keep page boundaries independent of the optional filters' timeout.
 *
 * It sat in a `"use cache"` entry of 60 s whose miss went to Saleor with the visitor waiting, and the count
 * is a `COUNT(*)` that costs a second or more on the 26 000 roof-rack sets. So every minute the next visit
 * paid for it, in every market, and a Saleor that was busy answered the next visitors late as well. Now the
 * entry above asks THIS, and this keeps the last answer and refreshes it behind the visitor
 * (`@/lib/cache/kept-read`); only a process that holds none yet makes a visitor wait.
 */
type Overview = NonNullable<CategoryOverviewQuery["category"]>;
export type CategoryRead = Overview & {
	/** Missing when not applicable, null for a temporarily incomplete read. */
	carrierOrder?: CarrierOrder | null;
};
export type CategoryOutcome = ResourceOutcome<CategoryRead>;

/**
 * As long as the `"use cache"` entry above it lives (`CATEGORY_CACHE_LIFE`). A change Saleor announces does not wait
 * for it: the webhook takes the answer out of use (`expireCategoryAnswers`).
 */
const FRESH_MS = 5 * 60_000;
/** What one load may take in all, retries included: the transport's own, which the visitor waited for before. */
const LOAD_DEADLINE_MS = 20_000;
/** A visitor of a process that holds no answer waits for the load, as it did. */
const WAIT_MS = LOAD_DEADLINE_MS;
const PAUSE_MS = 10_000;

interface CategoryRequest {
	readonly slug: string;
	readonly channel: string;
	readonly locale: string;
}

/** A fault travels as a throw through the kept read, and comes out of `readCategoryOutcome` as the outcome it is. */
class CategoryFault extends Error {
	constructor(readonly outcome: UpstreamError) {
		super(`[category] ${outcome.message}`);
		this.name = "CategoryFault";
	}
}

/** An empty category and an absent one end on their own, when the products or the texts arrive: never kept. */
const keptFor = (outcome: CategoryOutcome): number => {
	if (outcome.status !== "found" || !outcome.resource.products?.totalCount) return 0;
	return outcome.resource.carrierOrder === null ? PAUSE_MS : FRESH_MS;
};

const PAGE = 100;
// Other shelves only select totalCount.
const carrierShelves = new Set([
	"nosice-bicyklov",
	"nosice-bicyklov-na-tazne-zariadenie",
	"nosice-bicyklov-na-strechu",
	"nosice-lyzi",
]);

/** Keep the parent at one round trip through 200 items. Continue just the missing
 * span by cursor, up to the same limit as the shelf's filters. No count per page. */
async function readCarrierOrder(
	category: Overview,
	slug: string,
	channel: string,
	signal: AbortSignal,
): Promise<CarrierOrder | null | undefined> {
	const count = category.products?.totalCount;
	const skipped = (why: string) => {
		console.warn(
			`[Listing] carrier order skipped for ${channel}/${slug} (${count ?? "unknown"} products): ${why}`,
		);
		return null;
	};
	if (count === 0) return;
	if (!count) return skipped("missing total");
	if (count > READ_ALL_LIMIT) {
		skipped(`over the ${READ_ALL_LIMIT} limit`);
		return;
	}
	const edges = [...(category.products?.edges ?? [])];
	const tail = category.tail?.edges.length ?? 0;
	if (edges.length !== Math.min(count, PAGE)) return skipped("incomplete first page");
	while (edges.length + tail < count) {
		const after = edges.at(-1)?.cursor;
		if (!after) return skipped("missing continuation cursor");
		const first = Math.min(PAGE, count - edges.length - tail);
		const result = await executePublicGraphQL(CategoryOrderPageDocument, {
			variables: { id: category.id, channel, first, after, withPriority: hasCarrierPriority(slug) },
			cache: "no-store",
			retry: false,
			signal,
		});
		if (!result.ok) return skipped(`continuation failed (${result.error.type})`);
		const page = result.data?.category?.products;
		const moreExpected = edges.length + first < count;
		if (page?.edges?.length !== first || page.pageInfo?.hasNextPage !== moreExpected) {
			return skipped("incomplete continuation");
		}
		edges.push(...page.edges);
	}
	const order = carrierOrder({ ...category, products: { totalCount: count, edges } }, slug);
	return order ?? skipped("inconsistent product identities or cursors");
}

const keptCategory = createKeptRead<CategoryRequest, CategoryOutcome>({
	name: "category",
	freshMs: keptFor,
	pauseMs: PAUSE_MS,
	loadDeadlineMs: LOAD_DEADLINE_MS,
	load: async ({ slug, channel, locale }, signal) => {
		const lang = getLocaleConfigByLocale(locale).graphqlLanguageCode;
		const withIndex = carrierShelves.has(slug);
		const result = await lookupBySlug(
			locale,
			(data: CategoryOverviewQuery) => data.category,
			(slugLang) =>
				executePublicGraphQL(CategoryOverviewDocument, {
					variables: {
						slug,
						channel,
						lang,
						slugLang,
						skipTranslations: isSourceLocale(locale),
						first: withIndex ? PAGE : 1,
						withIndex,
						withTail: slug === "nosice-bicyklov",
						withPriority: hasCarrierPriority(slug),
					},
					// NOT cached by the data cache: this answer has its own life, and a fetch under it that is cached
					// as well is a second, older answer (2026-10-08: a category whose products had arrived minutes
					// earlier answered `noindex` to Bing's first visit).
					cache: "no-store",
					signal,
				}),
		);
		const outcome = toOutcome(result, (data) => resolveExactLocaleCategory(data.category, locale));
		if (outcome.status === "upstream-error") throw new CategoryFault(outcome);
		if (!withIndex || outcome.status !== "found") return outcome;
		const category = outcome.resource;
		const order = await readCarrierOrder(category, slug, channel, signal);
		// Metadata and the listing share this answer. Retain the plan, not the raw SKU and stock index.
		return {
			status: "found",
			resource: {
				...category,
				tail: undefined,
				products: { totalCount: category.products?.totalCount },
				carrierOrder: order,
			},
		};
	},
});

const keyOf = ({ slug, channel, locale }: CategoryRequest) => `${channel}\u0000${locale}\u0000${slug}`;

/**
 * The category's outcome: the held answer at once (fresh, or stale with a refresh behind it), else a load
 * the caller waits for. A fault comes back as the `upstream-error` outcome it is, and is never an answer.
 */
export async function readCategoryOutcome(
	slug: string,
	channel: string,
	locale: string,
): Promise<CategoryOutcome> {
	const request = { slug, channel, locale };
	try {
		return await keptCategory.read(keyOf(request), request, WAIT_MS);
	} catch (error) {
		// By name, not `instanceof`: the answer may have been loaded by another bundle's copy of this module.
		if (error instanceof Error && error.name === "CategoryFault" && "outcome" in error) {
			return (error as CategoryFault).outcome;
		}
		throw error;
	}
}

/** Loads the category into the process, waiting for all of it; resolves to whether an answer is held. */
export function prewarmCategoryOutcome(slug: string, channel: string, locale: string): Promise<boolean> {
	const request = { slug, channel, locale };
	return keptCategory.prewarm(keyOf(request), request);
}

/** For tests. */
export function __forgetCategoryOutcome(): void {
	keptCategory.forget();
}
