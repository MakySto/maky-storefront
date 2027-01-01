import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { marketHref } from "@/lib/channel-map";
import { type ReviewsCopy } from "@/lib/reviews/copy";
import { readGuestSession } from "@/lib/reviews/guest";
import { writtenMarket } from "@/lib/reviews/markets";
import { questionsOf } from "@/lib/reviews/own";
import { REVIEW_ANCHORS } from "@/lib/reviews/routes";
import { questionCopy } from "@/ui/components/reviews/client-copy";
import { GuestQuestion } from "@/ui/components/reviews/guest-question";
import { copyFor, PageFrame, privatePage, Waiting } from "@/ui/components/reviews/page-frame";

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
	// Switched off or not: the author still reads their question and can take it back.
	const market = writtenMarket(channel);
	if (!market) notFound();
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
