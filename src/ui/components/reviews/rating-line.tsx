import { Suspense, type ReactNode } from "react";
import { counted, type ReviewsCopy } from "@/lib/reviews/copy";
import { ratingWords } from "@/lib/reviews/labels";
import { reviewsMarket, type ReviewsMarket } from "@/lib/reviews/markets";
import { numbersOf } from "@/lib/reviews/numbers";
import { firstReviews, validQuestions } from "@/lib/reviews/public";
import { REVIEW_ANCHORS, REVIEW_ROUTES } from "@/lib/reviews/routes";
import { capabilitiesOf, reviewsState } from "@/lib/reviews/settings";
import { variantSubject, type Reviewed } from "@/lib/reviews/subject";
import { marketHref } from "@/lib/channel-map";
import { cn } from "@/lib/utils";
import { Stars } from "@/ui/components/product/star-rating";

const LOOK =
	"text-text-secondary hover:text-brand focus-visible:ring-ring inline-flex min-h-8 items-center gap-2 rounded-xs text-sm underline decoration-current/30 underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden";

/**
 * One quiet line under the name of the product: what people who bought exactly this gave it, and how many
 * questions are answered. It waits for the CMS on its own, so the price and the buy button never do, and its
 * height is held from the start.
 */
export function RatingLine({
	channel,
	product,
	className,
}: {
	channel: string;
	product: Reviewed;
	className?: string;
}) {
	const market = reviewsMarket(channel);
	if (!market) return null;
	return (
		<div className={cn("flex min-h-8 flex-wrap items-center gap-x-5 gap-y-1", className)}>
			<Suspense fallback={null}>
				<Line channel={channel} market={market} product={product} />
			</Suspense>
		</div>
	);
}

async function Line({
	channel,
	market,
	product,
}: {
	channel: string;
	market: ReviewsMarket;
	product: Reviewed;
}) {
	const { copy } = market;
	const { variantId } = product;
	const { reading, submissions, questions } = capabilitiesOf(await reviewsState(channel));
	if (!variantId || (!reading && !questions)) return null;
	const subject = variantSubject(variantId);
	const numbers = await numbersOf(market.code, subject, null);

	let rating: ReactNode = null;
	if (reading) {
		const list = numbers && numbers.own.ratingCount > 0 ? await firstReviews(market, subject) : null;
		const summary = list?.status === "ok" ? list.value.summary : null;
		if (!numbers || list?.status === "unavailable") rating = <Quiet>{copy.line.unavailable}</Quiet>;
		else if (summary && summary.ratingCount > 0)
			rating = <Rating copy={copy} stars1to5={summary.stars1to5} />;
		else {
			rating = (
				<>
					<Quiet>{copy.line.none[product.isSet ? "set" : "product"]}</Quiet>
					{submissions && (
						<a href={marketHref(market.slug, REVIEW_ROUTES.write)} rel="nofollow" className={LOOK}>
							{copy.line.write}
						</a>
					)}
				</>
			);
		}
	}

	const answered =
		questions && numbers && numbers.questionCount > 0
			? await validQuestions(market, product.productId, variantId)
			: null;
	const count = answered?.status === "ok" ? answered.value.length : 0;
	return (
		<>
			{rating}
			{questions && (
				<a href={`#${REVIEW_ANCHORS.questions}`} className={LOOK}>
					{count > 0 ? counted(copy.line.questions, count, copy.locale) : copy.line.ask}
				</a>
			)}
		</>
	);
}

const Quiet = ({ children }: { children: ReactNode }) => (
	<span className="text-text-secondary text-sm">{children}</span>
);

function Rating({ copy, stars1to5 }: { copy: ReviewsCopy; stars1to5: readonly number[] }) {
	const words = ratingWords(stars1to5, copy);
	return (
		<a href={`#${REVIEW_ANCHORS.own}`} className={LOOK}>
			<Stars value={words.exact} className="text-base" />
			<span>
				<span className="text-text-primary font-semibold">{words.value}</span> · {words.votes}
			</span>
		</a>
	);
}
