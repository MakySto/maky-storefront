import { type Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { marketHref } from "@/lib/channel-map";
import { filled } from "@/lib/reviews/copy";
import { reviewsPage, shopNumbers } from "@/lib/reviews/public";
import { REVIEW_ROUTES } from "@/lib/reviews/routes";
import { marketWith, reviewsState } from "@/lib/reviews/settings";
import { marketOpenGraph } from "@/lib/seo/metadata";
import { Stars } from "@/ui/components/product/star-rating";
import { buttonLook, LINK, noteLook } from "@/ui/components/reviews/kit";
import { copyFor, PageFrame, PageTitle, Waiting } from "@/ui/components/reviews/page-frame";
import { listCopy, Section } from "@/ui/components/reviews/product-reviews";
import { ReviewList } from "@/ui/components/reviews/review-list";

/**
 * `/sk/hodnotenie-obchodu`: how people found shopping here, over the last twelve months. It carries no
 * structured data: Google shows no stars for what a shop collects about itself.
 */
type Props = { params: Promise<{ channel: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
	const { channel, copy } = await copyFor(params);
	if (!copy) return { robots: { index: false, follow: false } };
	await connection();
	const canonical = marketHref(channel, REVIEW_ROUTES.shop);
	return {
		title: copy.shop.title,
		description: copy.shop.meta,
		alternates: { canonical },
		openGraph: marketOpenGraph(channel, canonical),
		...((await marketWith(channel, "shop")) ? {} : { robots: { index: false, follow: true } }),
	};
}

export default async function Page({ params }: Props) {
	const { channel, copy } = await copyFor(params);
	if (!copy) notFound();
	return (
		<PageFrame className="max-w-4xl">
			<PageTitle>{copy.shop.title}</PageTitle>
			<Suspense fallback={<Waiting />}>
				<Shop channel={channel} />
			</Suspense>
		</PageFrame>
	);
}

const SHOP = "shop";

async function Shop({ channel }: { channel: string }) {
	await connection();
	const state = await reviewsState(channel);
	if (state.state === "off") notFound();
	const { copy } = state.market;
	const unavailable = <p className={noteLook("plain", "mt-5")}>{copy.list.unavailable}</p>;
	if (state.state === "unavailable") return unavailable;
	const { market, capabilities } = state;
	if (!capabilities.shop) notFound();

	const [numbers, current, older] = await Promise.all([
		shopNumbers(market),
		reviewsPage({ market: market.code, subject: SHOP, period: "current" }),
		reviewsPage({ market: market.code, subject: SHOP, period: "older" }),
	]);
	if (numbers.status !== "ok" || !numbers.value || current.status !== "ok") return unavailable;
	const { aspects, from, to } = numbers.value;
	const date = new Intl.DateTimeFormat(copy.locale, { dateStyle: "long", timeZone: "Europe/Bratislava" });
	const decimal = new Intl.NumberFormat(copy.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
	const words = listCopy(copy);

	return (
		<>
			<p className="text-text-secondary mt-2">
				{filled(copy.shop.period, { from: date.format(new Date(from)), to: date.format(new Date(to)) })}
			</p>
			<div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
				{capabilities.submissions && (
					<Link
						href={marketHref(market.slug, REVIEW_ROUTES.write)}
						rel="nofollow"
						prefetch={false}
						className={buttonLook("plain")}
					>
						{copy.shop.write}
					</Link>
				)}
				<Link
					href={marketHref(market.slug, REVIEW_ROUTES.rules)}
					prefetch={false}
					className={`${LINK} inline-flex min-h-11 items-center text-sm`}
				>
					{copy.list.how}
				</Link>
			</div>

			<div className="mt-6 space-y-5">
				<Section id="aktualne" title={copy.shop.latest}>
					{current.value.summary?.ratingCount ? (
						<>
							<ReviewList
								channel={channel}
								subject={SHOP}
								period="current"
								initial={current.value}
								copy={words}
								context="shop"
							/>
						</>
					) : (
						<p className="text-text-secondary">{copy.shop.empty}</p>
					)}
				</Section>
				{aspects.length > 0 && (
					<Section id="podrobnejsie" title={copy.shop.aspects}>
						<dl className="grid gap-x-10 gap-y-3 sm:grid-cols-2">
							{aspects.map(({ aspect, mean, ratingCount }) => (
								<div key={aspect} className="flex items-center justify-between gap-4 text-sm">
									<dt className="text-text-primary font-medium">{copy.aspect[aspect]}</dt>
									<dd className="text-text-secondary flex items-center gap-2 whitespace-nowrap">
										<Stars value={mean} />
										{filled(copy.stars.outOf, { value: decimal.format(mean) })} ({ratingCount})
									</dd>
								</div>
							))}
						</dl>
					</Section>
				)}
				{older.status === "ok" && older.value.total > 0 && (
					<Section id="starsie" title={copy.shop.older}>
						<p className="text-text-secondary -mt-2 mb-4 text-sm">{copy.shop.olderHint}</p>
						<ReviewList
							channel={channel}
							subject={SHOP}
							period="older"
							initial={older.value}
							copy={words}
							context="shop"
							bigNumber={false}
						/>
					</Section>
				)}
			</div>
		</>
	);
}
