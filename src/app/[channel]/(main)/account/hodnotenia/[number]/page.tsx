import { notFound } from "next/navigation";
import { storefrontSession } from "@/lib/auth/storefront-session";
import { marketHref } from "@/lib/channel-map";
import { actorFor } from "@/lib/reviews/actor";
import { writtenMarket } from "@/lib/reviews/markets";
import { purchasesOf } from "@/lib/reviews/own";
import { REVIEW_ROUTES } from "@/lib/reviews/routes";
import { reviewsState } from "@/lib/reviews/settings";
import { AccountUnavailable } from "@/ui/components/account/account-unavailable";
import { ReloadAccount } from "@/ui/components/account/reload-account";
import { ownCopy } from "@/ui/components/reviews/client-copy";
import { buttonLook } from "@/ui/components/reviews/kit";
import { RatingDesk } from "@/ui/components/reviews/rating-desk";

/** `/sk/account/hodnotenia/1042?line=…`: rating one order of the signed-in customer. */
type Props = {
	params: Promise<{ channel: string; number: string }>;
	searchParams: Promise<{ line?: string | string[]; stars?: string | string[] }>;
};

export default async function AccountRatingPage({ params, searchParams }: Props) {
	if ((await storefrontSession()) !== "active") return <ReloadAccount />;
	const [{ channel, number }, { line, stars }] = await Promise.all([params, searchParams]);
	const market = writtenMarket(channel);
	if (!market) notFound();
	const door = { as: "account", order: number } as const;
	const actor = await actorFor(market, door);
	if (!actor.ok) {
		if (actor.code === "NOT_FOUND") notFound();
		return actor.code === "SIGNED_OUT" ? <ReloadAccount /> : <AccountUnavailable reason="orders" />;
	}
	const purchases = await purchasesOf(actor.value);
	if (!purchases.ok) return <AccountUnavailable reason="orders" />;
	const [purchase] = purchases.value;
	if (!purchase) notFound();
	const { copy } = market;
	const state = await reviewsState(channel);
	return (
		<RatingDesk
			channel={channel}
			door={door}
			initial={purchase}
			start={{
				line: typeof line === "string" ? line : null,
				stars: typeof stars === "string" && /^[1-5]$/.test(stars) ? Number(stars) : null,
			}}
			editable={state.state === "on" ? state.capabilities.submissions : state.state === "unavailable"}
			hrefs={{
				upload: marketHref(market.slug, REVIEW_ROUTES.photo),
				home: marketHref(market.slug),
				mine: marketHref(market.slug, REVIEW_ROUTES.account),
				contact: marketHref(market.slug, "/kontakt"),
			}}
			copy={ownCopy(copy)}
			reconnect={
				// A new tab: this one keeps what is written.
				<a
					href={marketHref(market.slug, "/login")}
					target="_blank"
					rel="noopener"
					className={buttonLook("plain")}
				>
					{copy.errors.signInButton}
				</a>
			}
		/>
	);
}
