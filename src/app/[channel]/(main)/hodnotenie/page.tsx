import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { hasAuthSession } from "@/lib/auth/has-auth-session";
import { marketHref } from "@/lib/channel-map";
import { type Purchase } from "@/lib/reviews/contract/types.generated";
import { type ReviewsCopy } from "@/lib/reviews/copy";
import { readGuestSession } from "@/lib/reviews/guest";
import { reviewsMarket } from "@/lib/reviews/markets";
import { purchasesOf } from "@/lib/reviews/own";
import { REVIEW_ROUTES } from "@/lib/reviews/routes";
import { ownCopy } from "@/ui/components/reviews/client-copy";
import { GuestRating } from "@/ui/components/reviews/guest-rating";
import { copyFor, PageFrame, PageTitle, privatePage, Waiting } from "@/ui/components/reviews/page-frame";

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
	const market = reviewsMarket(channel);
	if (!market) {
		return (
			<>
				<PageTitle>{copy.access.title}</PageTitle>
				<p className="text-text-secondary mt-3">{copy.access.off}</p>
			</>
		);
	}
	const [open, signedIn] = await Promise.all([openPurchase(), hasAuthSession()]);
	const href = (route: string) => marketHref(market.slug, route);
	return (
		<GuestRating
			channel={channel}
			purchase={open.purchase}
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
