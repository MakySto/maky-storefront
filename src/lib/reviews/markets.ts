import { CHANNEL_MAP, FRIENDLY_SLUGS, REVERSE_MAP } from "@/lib/channel-map";
import {
	marketForChannel,
	payloadLocaleForMarket,
	type MarketCode,
	type PayloadLocale,
} from "@/lib/cms/markets";
import { type Capabilities } from "./contract/types.generated";
import { reviewsCopy, type ReviewsCopy } from "./copy";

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
const MARKETS = "MAKY_REVIEWS_MARKETS";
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

const listed = (name: string): ReadonlySet<string> =>
	new Set(
		(process.env[name] ?? "")
			.split(",")
			.map((entry) => entry.trim())
			.filter(Boolean),
	);

/** The market when ratings may exist in it, otherwise `null`. Takes either form of the channel. */
export function reviewsMarket(channel: string): ReviewsMarket | null {
	const slug = REVERSE_MAP[channel] ?? channel;
	const code = marketForChannel(channel);
	if (!code || !FRIENDLY_SLUGS.has(slug) || !listed(MARKETS).has(slug)) return null;
	const { locale } = CHANNEL_MAP[slug];
	const copy = reviewsCopy(locale);
	return copy ? { slug, code, language: payloadLocaleForMarket(code), locale, copy } : null;
}

export const reviewsMarketSlugs = (): string[] => [...FRIENDLY_SLUGS].filter((slug) => reviewsMarket(slug));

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

/** What the CMS switched on, less what this process holds off. */
export function narrowed(capabilities: Capabilities): Capabilities {
	const off = listed(OFF);
	return Object.fromEntries(
		Object.entries(capabilities).map(([name, on]) => [name, on && !off.has(name)]),
	) as Capabilities;
}
