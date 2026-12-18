import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { getLocaleFromChannel } from "@/config/locale";
import { TYRE_SHELF_MARKETS } from "@/config/tyre-shelves";
import { REVERSE_MAP, marketHref } from "@/lib/channel-map";
import { readTyreFamilyCards } from "@/lib/tyre-size/family-cards";
import { tyrePagePath } from "@/lib/tyre-size/size-page-route";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";
import { TyreFamilyRail } from "./tyre-family-rail";
import { TYRE_HEADING } from "./tyre-size-links";

/**
 * "Snow chains by model", above the snow-chain listing: one card per model family, with how many of its sizes the
 * channel sells and the lowest price.
 *
 * The listing below it shows 145 products twelve at a time, and nearly all of them are one of thirteen models in
 * another size. A shopper who has not given a tyre size sees the thirteen first and opens the one they came for; a
 * crawler reaches every product in two steps (model, then size). It says the same to everyone, and it is plain links
 * in the served HTML.
 *
 * A row that scrolls sideways on a phone (thirteen cards one above another would push the listing off the first
 * three screens) and a single scrollable rail on larger screens. Nothing in a market that does not sell the shelf, and nothing when
 * the shop cannot be asked: the overview is an addition, and the listing below does not wait for it.
 */
export async function TyreFamilyDirectory({
	channel,
	loading = false,
}: {
	channel: string;
	loading?: boolean;
}) {
	if (!TYRE_SHELF_MARKETS.has(REVERSE_MAP[channel] ?? channel)) return null;

	// The Suspense fallback uses the same translated heading and reserved row height.
	// Only the resolved directory reads the catalogue.
	const cards = loading
		? null
		: await readTyreFamilyCards(channel).catch((error: unknown) => {
				console.warn(
					"[tyre-pages] the overview by model is left out:",
					error instanceof Error ? error.message : error,
				);
				return null;
			});
	// One family is not a choice between families.
	if (!loading && (!cards || cards.length < 2)) return null;

	const locale = getLocaleFromChannel(channel);
	const [t, plp] = await Promise.all([
		getTranslations({ locale, namespace: "tyrePages" }),
		getTranslations({ locale, namespace: "plp" }),
	]);
	const money = (amount: number, currency: string) =>
		new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount);

	return (
		<section
			aria-hidden={loading || undefined}
			aria-labelledby="tyre-family-directory"
			data-testid={loading ? undefined : "tyre-family-directory"}
			className="max-w-page mx-auto w-full px-4 pt-5 sm:px-6 lg:px-8"
		>
			<TyreFamilyRail
				previous={plp("previousPage")}
				next={plp("nextPage")}
				heading={
					<div>
						<h2 id="tyre-family-directory" className={TYRE_HEADING}>
							{t("familiesHeading")}
						</h2>
						<p className="text-text-secondary mt-1 text-sm leading-relaxed">{t("familiesLead")}</p>
					</div>
				}
			>
				{cards?.map((card) => {
					const kind = t(card.page.product === "sock" ? "familyKindSock" : "familyKindChain");
					return (
						<li
							key={card.page.key}
							className="w-[min(83%,19rem)] shrink-0 snap-start sm:w-72 lg:w-[calc(33.333%_-_0.5rem)] xl:w-[calc(25%_-_0.5625rem)]"
						>
							<Link
								prefetch={false}
								href={marketHref(channel, tyrePagePath(channel, card.page.slug))}
								className="group/card border-border-default bg-surface-card hover:border-brand/50 focus-visible:outline-brand flex h-full items-center gap-3 rounded-sm border p-3 transition-colors"
							>
								<span className="relative block aspect-square w-[32%] shrink-0 overflow-hidden rounded-xs">
									{card.image ? (
										<ResilientProductImage
											src={card.image}
											alt=""
											fill
											sizes="112px"
											className="object-contain"
										/>
									) : null}
								</span>
								<span className="flex min-w-0 flex-col items-start">
									<span className="text-brand text-[0.6875rem] font-bold tracking-[0.06em] uppercase">
										{kind}
									</span>
									<span className="text-text-primary group-hover/card:text-brand mt-1 text-base leading-tight font-bold tracking-[-0.02em] break-words">
										{card.page.name}
									</span>
									<span className="text-text-secondary mt-1 text-xs">
										{t("familyCardSizes", { count: card.count })}
									</span>
									<span className="text-text-primary mt-auto pt-1.5 text-base font-extrabold tracking-[-0.02em] tabular-nums">
										{t("familyCardFrom", { price: money(card.price, card.currency) })}
									</span>
								</span>
							</Link>
						</li>
					);
				})}
			</TyreFamilyRail>
		</section>
	);
}
