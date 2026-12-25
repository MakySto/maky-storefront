import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { cache } from "react";
import { answered, faulted, type CachedRead } from "@/lib/cache-fault";
import { type MarketCode } from "@/lib/cms/markets";
import { readPublicSettings } from "./client";
import { type Capabilities } from "./contract/types.generated";
import { narrowed, NOTHING_ON, reviewsMarket, type Capability, type ReviewsMarket } from "./markets";
import { done, failure, type Result } from "./result";
import { REVIEW_SETTINGS_TAG } from "./tags";

/** The webhook of the CMS drops this at once. For one that got lost: new after five minutes, gone after fifteen. */
async function readCapabilities(market: MarketCode): Promise<CachedRead<Capabilities>> {
	"use cache";
	cacheLife({ stale: 300, revalidate: 300, expire: 900 });
	cacheTag(REVIEW_SETTINGS_TAG);
	const answer = await readPublicSettings(market);
	return answer.status === "ok"
		? answered(answer.value.capabilities)
		: faulted("[reviews] settings unavailable");
}

export type ReviewsState =
	/** Not in this market, or not switched on. Nothing may hint that the feature exists. */
	| { readonly state: "off" }
	/** The market is on here, but the CMS did not say what is switched on. */
	| { readonly state: "unavailable"; readonly market: ReviewsMarket }
	| { readonly state: "on"; readonly market: ReviewsMarket; readonly capabilities: Capabilities };

/** What a page in this channel may show. Never throws: a page that sells must not depend on it. */
export const reviewsState = cache(async (channel: string): Promise<ReviewsState> => {
	const market = reviewsMarket(channel);
	if (!market) return { state: "off" };
	const read = await readCapabilities(market.code);
	if (!read.ok) return { state: "unavailable", market };
	const capabilities = narrowed(read.value);
	return Object.values(capabilities).some(Boolean) ? { state: "on", market, capabilities } : { state: "off" };
});

/** The market when `capability` is switched on in it, otherwise `null`. */
export async function marketWith(channel: string, capability: Capability): Promise<ReviewsMarket | null> {
	const state = await reviewsState(channel);
	return state.state === "on" && state.capabilities[capability] ? state.market : null;
}

/**
 * The same question asked by a command. A page can stay open for hours after a switch was turned, so every
 * command asks again. Off is a "no" the customer is told about; a CMS that does not say what is on is a "later",
 * and the form keeps its text either way.
 */
export async function allowed(
	channel: string,
	...capabilities: readonly Capability[]
): Promise<Result<ReviewsMarket>> {
	const state = await reviewsState(channel);
	if (state.state === "unavailable") return failure("UNAVAILABLE");
	return state.state === "on" && capabilities.every((name) => state.capabilities[name])
		? done(state.market)
		: failure("CAPABILITY_OFF");
}

/**
 * What a page of one's own may offer. Only a certain "no" closes it: when the CMS did not answer, the command
 * itself asks again. Taking a rating back is always possible and is not here.
 */
export function ownMay(state: ReviewsState): {
	readonly write: boolean;
	readonly guests: boolean;
	readonly edit: boolean;
} {
	if (state.state === "unavailable") return { write: true, guests: true, edit: true };
	const { submissions, guests, editing } = capabilitiesOf(state);
	return { write: submissions, guests: submissions && guests, edit: editing };
}

export const capabilitiesOf = (state: ReviewsState): Capabilities =>
	state.state === "on" ? state.capabilities : NOTHING_ON;
