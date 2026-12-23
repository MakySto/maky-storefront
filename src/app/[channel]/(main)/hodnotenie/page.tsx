import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { hasAuthSession } from "@/lib/auth/has-auth-session";
import { marketHref } from "@/lib/channel-map";
import { type Purchase } from "@/lib/reviews/contract/types.generated";
import { type ReviewsCopy } from "@/lib/reviews/copy";
import { readGuestSession } from "@/lib/reviews/guest";
import { writtenMarket } from "@/lib/reviews/markets";
import { purchasesOf } from "@/lib/reviews/own";
import { REVIEW_ROUTES } from "@/lib/reviews/routes";
import { reviewsState } from "@/lib/reviews/settings";
import { ownCopy } from "@/ui/components/reviews/client-copy";
import { GuestRating } from "@/ui/components/reviews/guest-rating";
import { copyFor, PageFrame, privatePage, Waiting } from "@/ui/components/reviews/page-frame";

/**
 * `/sk/hodnotenie`: how somebody without an account rates their purchase. The link from the e-mail stands
 * behind "#" and is read only in the browser; an open order is a session in a cookie of this page alone.
 */
type Props = { params: Promise<{ channel: string }> };

export async function generateMetadata({ params }: Props) {
	return privatePage((await copyFor(params)).copy?.access.title);
}

export default async function Page({ params }: Props) {
	const { channel, copy } = await copyFor(params);
	if (!copy) notFound();
	return (
		<PageFrame>
			<Suspense fallback={<Waiting />}>
				<Guest channel={channel} copy={copy} />
			</Suspense>
		</PageFrame>
	);
}

async function Guest({ channel, copy }: { channel: string; copy: ReviewsCopy }) {
	await connection();
	// Switched off or not: whoever has rated must still get to their own rating and take it back.
	const market = writtenMarket(channel);
	if (!market) notFound();
	const [open, signedIn, state] = await Promise.all([
		openPurchase(),
		hasAuthSession(),
		reviewsState(channel),
	]);
	const href = (route: string) => marketHref(market.slug, route);
	return (
		<GuestRating
			channel={channel}
			purchase={open.purchase}
			// Only a certain "no" closes the form. A CMS that did not answer is asked again by the command itself.
			writable={state.state === "on" ? state.capabilities.submissions : state.state === "unavailable"}
			unavailable={open.unavailable}
			signedIn={signedIn}
			hrefs={{
				self: href(REVIEW_ROUTES.write),
				upload: href(REVIEW_ROUTES.photo),
				home: marketHref(market.slug),
				contact: href("/kontakt"),
				signIn: href("/login"),
				account: href(REVIEW_ROUTES.account),
			}}
			copy={{ ...ownCopy(copy), access: copy.access }}
		/>
	);
}

async function openPurchase(): Promise<{ purchase: Purchase | null; unavailable: boolean }> {
	const session = await readGuestSession("review");
	if (!session) return { purchase: null, unavailable: false };
	const read = await purchasesOf({ type: "session", session });
	return {
		purchase: read.ok ? read.value[0] ?? null : null,
		// A session that ended is an ordinary visit without one; anything else is our trouble, and is said.
		unavailable: !read.ok && read.code !== "SESSION_ENDED",
	};
}
