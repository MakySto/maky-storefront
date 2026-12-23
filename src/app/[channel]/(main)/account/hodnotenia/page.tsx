import Link from "next/link";
import { notFound } from "next/navigation";
import { storefrontSession } from "@/lib/auth/storefront-session";
import { marketHref } from "@/lib/channel-map";
import { type Purchase } from "@/lib/reviews/contract/types.generated";
import { filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { writtenMarket } from "@/lib/reviews/markets";
import { readAccountOrders } from "@/lib/reviews/orders";
import { purchasesOf, questionsOf, reviewsOf } from "@/lib/reviews/own";
import { REVIEW_ANCHORS, REVIEW_ROUTES } from "@/lib/reviews/routes";
import { reviewsState } from "@/lib/reviews/settings";
import { AccountUnavailable } from "@/ui/components/account/account-unavailable";
import { ReloadAccount } from "@/ui/components/account/reload-account";
import { ownCopy, questionCopy } from "@/ui/components/reviews/client-copy";
import { buttonLook, noteLook, TEXT_BUTTON } from "@/ui/components/reviews/kit";
import { OwnQuestions, OwnRatings } from "@/ui/components/reviews/own-lists";
import { SHOP } from "@/ui/components/reviews/rating-desk";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";

/** `/sk/account/hodnotenia`: what the customer can rate, what they rated and what they asked. */
type Props = {
	params: Promise<{ channel: string }>;
	searchParams: Promise<{ after?: string }>;
};

export default async function AccountReviewsPage({ params, searchParams }: Props) {
	if ((await storefrontSession()) !== "active") return <ReloadAccount />;
	const { channel } = await params;
	const { after } = await searchParams;
	// Switched off or not: own ratings and questions stay readable and can be taken back.
	const market = writtenMarket(channel);
	if (!market) notFound();
	const { copy } = market;
	const state = await reviewsState(channel);
	const writable = state.state === "on" ? state.capabilities.submissions : state.state === "unavailable";
	const orders = await readAccountOrders(market, { after });
	if (orders.status === "signed-out") return <ReloadAccount />;
	if (orders.status === "unavailable") return <AccountUnavailable reason="orders" />;

	const { actor, next } = orders;
	// Own ratings and questions need no order, so they are asked for without the list of them.
	const author = { ...actor, orders: [] };
	const [purchases, reviews, questions] = await Promise.all([
		actor.orders.length ? purchasesOf(actor) : null,
		after ? null : reviewsOf(author),
		after ? null : questionsOf(author),
	]);
	const href = (route: string) => marketHref(market.slug, route);
	const open = (purchases?.ok ? purchases.value : []).flatMap((purchase) => rateable(purchase) ?? []);
	const failed = (
		<p role="alert" className={noteLook("warn")}>
			{copy.account.unavailable}
		</p>
	);

	return (
		<div className="space-y-10">
			<h1 className="text-2xl font-semibold tracking-tight">{copy.account.title}</h1>

			<section aria-labelledby="ohodnotit">
				<h2 id="ohodnotit" className="mb-3 text-lg font-semibold">
					{copy.account.canRate}
				</h2>
				{purchases && !purchases.ok ? (
					failed
				) : open.length ? (
					<div className="space-y-4">
						{open.map(({ purchase, lines }) => (
							<Order key={purchase.order.id} {...{ purchase, lines, copy }} orderHref={href} />
						))}
					</div>
				) : (
					<p className="text-text-secondary">{writable ? copy.account.canRateNone : copy.access.off}</p>
				)}
				{(next || after) && (
					<nav className="mt-3 flex flex-wrap gap-x-6">
						{after && (
							<Link href={href(REVIEW_ROUTES.account)} className={TEXT_BUTTON}>
								{copy.account.newer}
							</Link>
						)}
						{next && (
							<Link
								href={`${href(REVIEW_ROUTES.account)}?after=${encodeURIComponent(next)}`}
								className={TEXT_BUTTON}
							>
								{copy.account.older}
							</Link>
						)}
					</nav>
				)}
			</section>

			{reviews && (
				<section aria-labelledby="moje-hodnotenia">
					<h2 id="moje-hodnotenia" className="mb-3 text-lg font-semibold">
						{copy.account.mine}
					</h2>
					{!reviews.ok ? (
						failed
					) : reviews.value.length ? (
						<OwnRatings
							channel={channel}
							reviews={reviews.value}
							photosOn={purchases?.ok ? purchases.value.some(({ photos }) => photos) : false}
							editable={writable}
							uploadHref={href(REVIEW_ROUTES.photo)}
							signInHref={href("/login")}
							copy={ownCopy(copy)}
						/>
					) : (
						<p className="text-text-secondary">{copy.account.mineNone}</p>
					)}
				</section>
			)}

			{questions && (!questions.ok || questions.value.length > 0) && (
				<section aria-labelledby="moje-otazky">
					<h2 id="moje-otazky" className="mb-3 text-lg font-semibold">
						{copy.account.questions}
					</h2>
					{questions.ok ? (
						<OwnQuestions
							channel={channel}
							questions={questions.value}
							productBase={`${marketHref(market.slug)}/`}
							anchor={REVIEW_ANCHORS.questions}
							signInHref={href("/login")}
							copy={questionCopy(copy)}
						/>
					) : (
						failed
					)}
				</section>
			)}
		</div>
	);
}

type Line = Purchase["lines"][number];

/** An order with something left to rate. The shop alone is offered only when none of its goods is. */
function rateable(purchase: Purchase): { purchase: Purchase; lines: readonly Line[] } | null {
	const lines = purchase.lines.filter(({ product, part }) => product.choice || part.choice);
	return lines.length || purchase.shop.choice ? { purchase, lines } : null;
}

function Order({
	purchase,
	lines,
	copy,
	orderHref,
}: {
	purchase: Purchase;
	lines: readonly Line[];
	copy: ReviewsCopy;
	orderHref: (route: string) => string;
}) {
	const { number, placedAt } = purchase.order;
	const date = new Intl.DateTimeFormat(copy.locale, { dateStyle: "long", timeZone: "Europe/Bratislava" });
	const rate = (line: string) =>
		`${orderHref(REVIEW_ROUTES.accountOrder(number))}?line=${encodeURIComponent(line)}`;
	return (
		<div className="border-border-subtle rounded-xl border">
			<p className="text-text-secondary border-border-subtle border-b px-4 py-3 text-sm sm:px-5">
				{filled(copy.account.order, { number, date: date.format(new Date(placedAt)) })}
			</p>
			<ul className="divide-border-subtle divide-y">
				{(lines.length ? lines : [null]).map((line) => (
					<li
						key={line?.id ?? SHOP}
						className="flex flex-wrap items-center gap-4 px-4 py-4 sm:flex-nowrap sm:px-5"
					>
						{line?.imageUrl && (
							<ResilientProductImage
								src={line.imageUrl}
								alt=""
								width={64}
								height={64}
								className="size-16 shrink-0 rounded-lg object-contain"
							/>
						)}
						<span className="min-w-0 flex-1 text-sm font-medium break-words">
							{line ? [line.name, line.variantName].filter(Boolean).join(" · ") : copy.account.shop}
						</span>
						<Link href={rate(line?.id ?? SHOP)} className={buttonLook("plain", "w-full sm:w-auto")}>
							{copy.account.orderButton}
							<span className="sr-only">: {line?.name ?? copy.account.shop}</span>
						</Link>
					</li>
				))}
			</ul>
		</div>
	);
}
