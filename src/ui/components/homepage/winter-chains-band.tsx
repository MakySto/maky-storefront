import Image from "next/image";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowRightIcon, SnowflakeIcon } from "lucide-react";
import { getLocaleFromChannel } from "@/config/locale";
import { categoryUrlFor } from "@/config/category-routes";
import { TYRE_SHELF_MARKETS, TYRE_SHELF_SLUG } from "@/config/tyre-shelves";
import { REVERSE_MAP, marketHref } from "@/lib/channel-map";
import type { SceneryImage } from "@/lib/homepage/scenery";
import { readTyreShelfOffer, tyrePagePath } from "@/lib/tyre-size/size-page-route";
import { offeredTyreRims } from "@/lib/tyre-size/size-pages";
import { TyreSizeLauncher } from "@/ui/components/vehicle/tyre-size-launcher";

const CHIP =
	"border-border-default bg-surface-card text-text-primary hover:border-action-primary hover:text-action-primary inline-flex min-h-11 min-w-12 items-center justify-center rounded-sm border px-2.5 text-sm sm:min-w-14 font-bold tabular-nums transition-colors";

/**
 * The seasonal band under the categories: "Snehové reťaze podľa rozmeru pneumatík", the rims as links to their
 * pages, the size entered in the vehicle window's tyres tab, and the whole shelf (proposal of
 * 2026-11-28, PR 2).
 *
 * Seasonal and only where it can lead somewhere: in the chain season (`isChainSeason`), in a market
 * that sells the shelf (`TYRE_SHELF_MARKETS` and the market's own categories), with at least one rim
 * the channel sells a product for. The rims are the ones the shelf's own directory lists
 * (`TyreSizeDirectory`), by the same rule: what the channel sells, and the sealed list alone when the
 * shop cannot be asked, since every rim it names has a page either way. No price "from" here: the
 * shelf holds chains and textile socks, and one "od" price under "Snehové reťaze" would not say which
 * of them it is the price of; the rim and size pages print their own "Ceny od".
 *
 * Amber, the semantic colour of seasonal highlights (CLAUDE.md §4); the chips and the links are
 * secondary actions, the hero keeps the page's one green button.
 */
export async function WinterChainsBand({
	channel,
	inSeason,
	offered,
	photo,
}: {
	channel: string;
	/** Today is in the chain season (`chainSeasonNow`). */
	inSeason: boolean;
	/** The market sells the snow-chain shelf (`offersCategory`). */
	offered: boolean;
	photo: SceneryImage | null;
}) {
	if (!inSeason || !offered) return null;
	if (!TYRE_SHELF_MARKETS.has(REVERSE_MAP[channel] ?? channel)) return null;

	const onSale = await readTyreShelfOffer(channel)
		.then((offer) => offer?.onSale ?? null)
		.catch(() => null);
	const rims = offeredTyreRims(onSale);
	if (rims.length === 0) return null;

	const locale = getLocaleFromChannel(channel);
	const [tPages, tSize] = await Promise.all([
		getTranslations({ locale, namespace: "tyrePages" }),
		getTranslations({ locale, namespace: "tyreSize" }),
	]);

	return (
		<section
			aria-labelledby="winter-chains"
			data-testid="winter-chains-band"
			className="max-w-page mx-auto px-4 pt-8 sm:px-6 sm:pt-10 lg:px-8"
		>
			<div className="border-border-default bg-promo-bg grid overflow-hidden rounded-md border sm:grid-cols-[10rem_1fr] lg:grid-cols-[13rem_1fr]">
				{photo && (
					<div className="relative hidden sm:block">
						<Image
							src={photo.url}
							alt=""
							fill
							sizes="(min-width: 1024px) 13rem, 10rem"
							style={{ objectPosition: photo.position }}
							className="object-cover mix-blend-multiply"
						/>
					</div>
				)}
				<div className={photo ? "p-5 sm:p-6" : "p-5 sm:col-span-2 sm:p-6"}>
					<div className="flex items-center gap-2.5">
						<SnowflakeIcon className="text-promo size-6 shrink-0" strokeWidth={2} aria-hidden="true" />
						<h2
							id="winter-chains"
							className="text-text-primary text-xl font-extrabold tracking-[-0.02em] sm:text-2xl"
						>
							{tPages("directoryHeading")}
						</h2>
					</div>
					<p className="text-text-secondary mt-1.5 text-sm sm:text-base">{tPages("directoryLead")}</p>
					<ul className="mt-4 flex flex-wrap gap-2">
						{rims.map((rim) => (
							<li key={rim.slug}>
								<Link href={marketHref(channel, tyrePagePath(channel, rim.slug))} className={CHIP}>
									{tPages("rimCrumb", { rim: rim.rim })}
								</Link>
							</li>
						))}
					</ul>
					<div className="mt-3 flex flex-wrap items-center gap-x-5 text-sm">
						<TyreSizeLauncher
							label={tSize("fitEnter")}
							className="text-text-link hover:text-text-link-hover min-h-10 font-semibold"
						/>
						<Link
							href={marketHref(channel, categoryUrlFor(channel, TYRE_SHELF_SLUG))}
							className="text-text-primary hover:text-brand group inline-flex min-h-10 items-center gap-1.5 font-semibold transition-colors"
						>
							{tPages("allChains")}
							<ArrowRightIcon
								className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
								strokeWidth={2.25}
								aria-hidden="true"
							/>
						</Link>
					</div>
				</div>
			</div>
		</section>
	);
}
