import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { marketHref } from "@/lib/channel-map";
import { type ReviewsCopy } from "@/lib/reviews/copy";
import { readGuestSession } from "@/lib/reviews/guest";
import { reviewsMarket } from "@/lib/reviews/markets";
import { questionsOf } from "@/lib/reviews/own";
import { REVIEW_ANCHORS } from "@/lib/reviews/routes";
import { questionCopy } from "@/ui/components/reviews/client-copy";
import { GuestQuestion } from "@/ui/components/reviews/guest-question";
import { copyFor, PageFrame, PageTitle, privatePage, Waiting } from "@/ui/components/reviews/page-frame";

/** `/sk/otazka`: the author's own question, opened by the link in the e-mail. */
type Props = { params: Promise<{ channel: string }> };

export async function generateMetadata({ params }: Props) {
	return privatePage((await copyFor(params)).copy?.question.title);
}

export default async function Page({ params }: Props) {
	const { channel, copy } = await copyFor(params);
	if (!copy) notFound();
	return (
		<PageFrame>
			<Suspense fallback={<Waiting />}>
				<Question channel={channel} copy={copy} />
			</Suspense>
		</PageFrame>
	);
}

async function Question({ channel, copy }: { channel: string; copy: ReviewsCopy }) {
	await connection();
	const market = reviewsMarket(channel);
	if (!market) {
		return (
			<>
				<PageTitle>{copy.question.title}</PageTitle>
				<p className="text-text-secondary mt-3">{copy.access.failed}</p>
			</>
		);
	}
	const session = await readGuestSession("question");
	const read = session ? await questionsOf({ type: "session", session }) : null;
	return (
		<GuestQuestion
			channel={channel}
			questions={read?.ok ? read.value : null}
			productHrefs={{ before: `${marketHref(market.slug)}/`, anchor: `#${REVIEW_ANCHORS.questions}` }}
			homeHref={marketHref(market.slug)}
			copy={{ ...questionCopy(copy), access: copy.access, home: copy.sent.home }}
		/>
	);
}
