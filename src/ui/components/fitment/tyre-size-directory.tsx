import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { getLocaleFromChannel } from "@/config/locale";
import { TYRE_SHELF_MARKETS } from "@/config/tyre-shelves";
import { REVERSE_MAP, marketHref } from "@/lib/channel-map";
import { readTyreShelfOffer, tyrePagePath } from "@/lib/tyre-size/size-page-route";
import {
	offeredTyreRims,
	popularTyreSizes,
	tyreSizeOffer,
	type TyreSizePage,
} from "@/lib/tyre-size/size-pages";
import { cn } from "@/lib/utils";
import { TYRE_HEADING, TYRE_SIZE_LINK, type TyreWidthGroup } from "./tyre-size-links";

/** How many sizes the shelf names as shortcuts; the rim pages hold the rest. */
export const POPULAR_SIZES = 30;

/** Unavailable sizes stay visible as text. If the shelf cannot be read, each size still has a page. */
export function tyreWidthGroups(
	channel: string,
	sizes: readonly TyreSizePage[],
	onSale: ReadonlySet<string> | null,
	widthLabel: (width: number) => string,
): TyreWidthGroup[] {
	const byWidth = new Map<number, TyreWidthGroup>();
	for (const { width, label, slug } of sizes) {
		let group = byWidth.get(width);
		if (!group) {
			group = { width, heading: widthLabel(width), sizes: [] };
			byWidth.set(width, group);
		}
		const offered = onSale === null || tyreSizeOffer(label, onSale).codes.length > 0;
		group.sizes.push({ label, href: offered ? marketHref(channel, tyrePagePath(channel, slug)) : null });
	}
	return [...byWidth.values()];
}

export function PopularTyreLinks({ channel, sizes }: { channel: string; sizes: TyreSizePage[] }) {
	return (
		<ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(6.25rem,1fr))] gap-2">
			{sizes.map(({ slug, label }) => (
				<li key={slug}>
					<Link
						href={marketHref(channel, tyrePagePath(channel, slug))}
						prefetch={false}
						className={cn(
							TYRE_SIZE_LINK,
							"border-status-success-border bg-status-success-bg text-cta hover:bg-cta hover:text-cta-text w-full",
						)}
					>
						{label}
					</Link>
				</li>
			))}
		</ul>
	);
}

/**
 * "Snow chains by tyre size", under the snow-chain listing: the rims, and the common sizes as shortcuts.
 *
 * The listing pages its 145 products twelve at a time, and nothing on it led to a page about a size. These are plain
 * links in the served HTML, so a visitor who would rather pick from a list than type a size has one, and a crawler
 * that arrives on the shelf reaches every size page in two steps (rim, then size).
 *
 * It says the same to everyone: it does not read the visitor's remembered size. It renders nothing in a market that
 * does not sell the shelf, and when the shop cannot be asked it links from the sealed list alone, since every size it
 * names has a page either way.
 */
export async function TyreSizeDirectory({ channel }: { channel: string }) {
	if (!TYRE_SHELF_MARKETS.has(REVERSE_MAP[channel] ?? channel)) return null;

	const onSale = await readTyreShelfOffer(channel)
		.then((offer) => offer?.onSale ?? null)
		.catch(() => null);
	const rims = offeredTyreRims(onSale);
	if (rims.length === 0) return null;
	const popular = popularTyreSizes(onSale, POPULAR_SIZES);

	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "tyrePages" });
	const href = (slug: string) => marketHref(channel, tyrePagePath(channel, slug));

	return (
		<section
			aria-labelledby="tyre-size-directory"
			data-testid="tyre-size-directory"
			className="border-border-default max-w-page mx-auto mt-10 w-full border-t px-4 pt-8 pb-4 sm:px-6 lg:px-8"
		>
			<h2 id="tyre-size-directory" className={TYRE_HEADING}>
				{t("directoryHeading")}
			</h2>
			<p className="text-text-secondary mt-2 text-sm leading-relaxed sm:text-base">{t("directoryLead")}</p>
			<ul className="mt-4 flex flex-wrap gap-2">
				{rims.map((rim) => (
					<li key={rim.slug}>
						<Link href={href(rim.slug)} className={cn(TYRE_SIZE_LINK, "min-w-14")}>
							{t("rimCrumb", { rim: rim.rim })}
						</Link>
					</li>
				))}
			</ul>
			{popular.length > 0 && (
				<>
					<h3 className="text-text-primary mt-6 text-base font-bold">{t("popularHeading")}</h3>
					<PopularTyreLinks channel={channel} sizes={popular} />
				</>
			)}
		</section>
	);
}
