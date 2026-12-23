import { type ReactNode } from "react";
import Link from "next/link";
import { marketHref } from "@/lib/channel-map";
import { filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { shownTo } from "@/lib/reviews/fit-answers";
import { ratingWords } from "@/lib/reviews/labels";
import { type ReviewsMarket } from "@/lib/reviews/markets";
import { numbersOf } from "@/lib/reviews/numbers";
import { firstReviews, shopNumbers, validQuestions } from "@/lib/reviews/public";
import { REVIEW_ANCHORS, REVIEW_ROUTES } from "@/lib/reviews/routes";
import { reviewsState } from "@/lib/reviews/settings";
import { variantSubject, type Reviewed } from "@/lib/reviews/subject";
import { cn } from "@/lib/utils";
import { Stars } from "@/ui/components/product/star-rating";
import { questionCars } from "./cars";
import { type ProductFact } from "./facts";
import { HashTarget } from "./hash-target";
import { buttonLook, CARD, HEADING, LINK } from "./kit";
import { QuestionList } from "./question-list";
import { ReviewList, type ListCopy } from "./review-list";

/** Only the texts the lists print travel to the browser, not the whole file. */
export const listCopy = ({
	list,
	counts,
	stars,
	locale,
	shop,
	parts,
	report,
	dictionary,
	aspect,
}: ReviewsCopy): ListCopy => ({ list, counts, stars, locale, shop, parts, report, dictionary, aspect });

/**
 * Everything customers say about this exact variant: its own ratings, the ratings of the same documented bars
 * in other sets, and the answered questions. The first posts are in the HTML. Below the purchase, in a
 * boundary of its own: when the CMS is slow or down, the product still sells.
 */
export async function ProductReviews({
	channel,
	product,
	facts,
	className,
}: {
	channel: string;
	product: Reviewed;
	/** The public parameters of the product, shown to somebody who is asking about one of them. */
	facts: readonly ProductFact[];
	className?: string;
}) {
	const state = await reviewsState(channel);
	if (state.state === "off") return null;
	if (state.state === "unavailable") {
		const { copy } = state.market;
		return (
			<div className={className}>
				<Section id={REVIEW_ANCHORS.own} title={copy.list.title[product.isSet ? "set" : "product"]}>
					<Quiet>{copy.list.unavailable}</Quiet>
				</Section>
			</div>
		);
	}
	const { market, capabilities } = state;
	const { copy } = market;
	const { variantId, bars } = product;
	const subject = variantId ? variantSubject(variantId) : null;
	const component = capabilities.parts && bars ? bars.subject : null;
	const numbers = subject ? await numbersOf(market.code, subject, component) : null;
	const [own, parts, shop] = await Promise.all([
		capabilities.reading && subject && numbers && numbers.own.ratingCount > 0
			? firstReviews(market, subject)
			: null,
		component && numbers?.component?.ratingCount ? firstReviews(market, component) : null,
		capabilities.shop ? shopNumbers(market) : null,
	]);
	const kind = product.isSet ? "set" : "product";
	const write = marketHref(market.slug, REVIEW_ROUTES.write);

	return (
		<div className={cn("space-y-4 lg:space-y-6", className)}>
			{capabilities.reading && (
				<Section
					id={REVIEW_ANCHORS.own}
					title={copy.list.title[kind]}
					action={
						capabilities.submissions &&
						variantId && (
							<Link href={write} rel="nofollow" prefetch={false} className={buttonLook("plain")}>
								{copy.line.write}
							</Link>
						)
					}
				>
					{!variantId ? (
						<Quiet>{copy.list.chooseVariant}</Quiet>
					) : !numbers || own?.status === "unavailable" ? (
						<Quiet>{copy.list.unavailable}</Quiet>
					) : own?.value.summary?.ratingCount ? (
						<ReviewList
							key={subject}
							channel={channel}
							subject={subject!}
							initial={own.value}
							copy={listCopy(copy)}
							context="own"
							variantId={variantId}
						/>
					) : (
						<Quiet>{copy.list.empty[kind]}</Quiet>
					)}
					<Link
						href={marketHref(market.slug, REVIEW_ROUTES.rules)}
						prefetch={false}
						className={cn(LINK, "mt-4 inline-flex min-h-8 items-center text-sm")}
					>
						{copy.list.how}
					</Link>
				</Section>
			)}

			{parts?.status === "ok" && parts.value.summary?.ratingCount && bars ? (
				<Section id={REVIEW_ANCHORS.parts} title={copy.parts.title}>
					<p className="text-text-secondary -mt-2 mb-5 max-w-[72ch] text-sm leading-relaxed">
						{filled(copy.parts.intro, { label: bars.label })} {copy.parts.warning}
					</p>
					<ReviewList
						key={bars.subject}
						channel={channel}
						subject={bars.subject}
						initial={parts.value}
						copy={listCopy(copy)}
						context="part"
						variantId={variantId ?? undefined}
					/>
				</Section>
			) : null}

			{capabilities.questions && variantId && (
				<Questions
					channel={channel}
					market={market}
					product={{ ...product, variantId }}
					expected={numbers?.questionCount ?? null}
					facts={facts}
					community={capabilities.community}
				/>
			)}

			{shop?.status === "ok" && shop.value?.summary.ratingCount ? (
				<p className="text-text-secondary flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-sm">
					<Stars value={shop.value.summary.mean ?? 0} className="text-base" />
					<Link href={marketHref(market.slug, REVIEW_ROUTES.shop)} prefetch={false} className={LINK}>
						{filled(copy.shop.product, { value: ratingWords(shop.value.summary.stars1to5, copy).mean ?? "" })}
					</Link>
					<span>({ratingWords(shop.value.summary.stars1to5, copy).votes})</span>
				</p>
			) : null}
		</div>
	);
}

async function Questions({
	channel,
	market,
	product,
	expected,
	facts,
	community,
}: {
	channel: string;
	market: ReviewsMarket;
	product: Reviewed & { variantId: string };
	/** How many answers the CMS has; `null` when it did not say. */
	expected: number | null;
	facts: readonly ProductFact[];
	community: boolean;
}) {
	const { copy } = market;
	const [read, cars] = await Promise.all([
		expected === 0 ? null : validQuestions(market, product.productId, product.variantId),
		questionCars(channel, product.productId, product.variantId),
	]);
	return (
		<Section id={REVIEW_ANCHORS.questions} title={copy.questions.title}>
			<QuestionList
				key={product.variantId}
				channel={channel}
				product={{
					slug: product.slug,
					variantId: product.variantId,
					name: [product.name, product.variantName].filter(Boolean).join(" · "),
				}}
				questions={read?.status === "ok" ? shownTo(read.value, cars.mine) : []}
				state={read?.status === "unavailable" ? "unavailable" : "ok"}
				facts={facts}
				cars={cars}
				vehicleHref={marketHref(market.slug, "/konfigurator")}
				contactHref={marketHref(market.slug, "/kontakt")}
				community={community}
				signInHref={marketHref(market.slug, "/login")}
				copy={{
					questions: copy.questions,
					ask: copy.ask,
					counts: copy.counts,
					list: copy.list,
					report: copy.report,
					errors: copy.errors,
					locale: copy.locale,
				}}
			/>
		</Section>
	);
}

export function Section({
	id,
	title,
	action,
	children,
}: {
	id: string;
	title: string;
	action?: ReactNode;
	children: ReactNode;
}) {
	const heading = `${id}-nadpis`;
	return (
		<section id={id} aria-labelledby={heading} className={cn(CARD, "scroll-mt-(--header-offset)")}>
			<HashTarget id={id} />
			<div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
				<h2 id={heading} className={HEADING}>
					{title}
				</h2>
				{action}
			</div>
			{children}
		</section>
	);
}

const Quiet = ({ children }: { children: ReactNode }) => (
	<p className="text-text-secondary max-w-[72ch] leading-relaxed">{children}</p>
);
