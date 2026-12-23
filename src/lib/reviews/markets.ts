import { CHANNEL_MAP, REVERSE_MAP } from "@/lib/channel-map";
import {
	marketForChannel,
	payloadLocaleForMarket,
	type MarketCode,
	type PayloadLocale,
} from "@/lib/cms/markets";
import { type Capabilities } from "./contract/types.generated";
import { reviewsCopy, type ReviewsCopy } from "./copy";
import { listed, reviewMarketSlugs, WRITTEN_MARKETS } from "./market-list";

/**
 * Where the storefront may show ratings and questions at all.
 *
 *   MAKY_REVIEWS_MARKETS="sk"        markets, by their address; unset means nowhere
 *   MAKY_REVIEWS_OFF="photos,seo"    single parts held off here whatever the CMS says
 *
 * Both are read on every call, so a restart is enough and no build carries them. They only ever narrow: a
 * part is on when this process allows the market, the market has its texts written, and the CMS has the part
 * switched on for that market (`settings.ts`). Anything unknown is off.
 */
const OFF = "MAKY_REVIEWS_OFF";

export type Capability = keyof Capabilities;

export interface ReviewsMarket {
	/** The market in the address: `sk`. */
	readonly slug: string;
	/** The market in the contract: `SK`. */
	readonly code: MarketCode;
	readonly language: PayloadLocale;
	/** The storefront locale: `sk-SK`. */
	readonly locale: string;
	readonly copy: ReviewsCopy;
}

/**
 * The market with its texts, whether it is switched on or not. Only for what a switch must not take away from
 * somebody who already wrote: seeing their own words, taking them back, leaving the list of invitations.
 */
export function writtenMarket(channel: string): ReviewsMarket | null {
	const slug = REVERSE_MAP[channel] ?? channel;
	const code = marketForChannel(channel);
	if (!code || !WRITTEN_MARKETS.includes(slug)) return null;
	const { locale } = CHANNEL_MAP[slug];
	const copy = reviewsCopy(locale);
	return copy ? { slug, code, language: payloadLocaleForMarket(code), locale, copy } : null;
}

/** The market when ratings may exist in it, otherwise `null`. Takes either form of the channel. */
export function reviewsMarket(channel: string): ReviewsMarket | null {
	const market = writtenMarket(channel);
	return market && reviewMarketSlugs().includes(market.slug) ? market : null;
}

export const NOTHING_ON: Capabilities = {
	reading: false,
	submissions: false,
	shop: false,
	questions: false,
	parts: false,
	photos: false,
	invitations: false,
	reminder: false,
	sorting: false,
	seo: false,
	export: false,
	translations: false,
	community: false,
};

/** Held off in this process, whatever the CMS says. */
export const heldOffHere = (name: Capability): boolean => listed(OFF).has(name);

/** What the CMS switched on, less what this process holds off. */
export function narrowed(capabilities: Capabilities): Capabilities {
	return Object.fromEntries(
		Object.entries(capabilities).map(([name, on]) => [name, on && !heldOffHere(name as Capability)]),
	) as Capabilities;
}
