import { notFound } from "next/navigation";
import { marketHref } from "@/lib/channel-map";
import { copyFor, PageFrame, privatePage } from "@/ui/components/reviews/page-frame";
import { Unsubscribe } from "@/ui/components/reviews/unsubscribe";

/** `/sk/hodnotenie/odhlasenie`: works even while ratings are switched off. */
type Props = { params: Promise<{ channel: string }> };

export async function generateMetadata({ params }: Props) {
	return privatePage((await copyFor(params)).copy?.unsubscribe.title);
}

export default async function Page({ params }: Props) {
	const { channel, copy } = await copyFor(params);
	if (!copy) notFound();
	return (
		<PageFrame>
			<Unsubscribe homeHref={marketHref(channel)} copy={copy.unsubscribe} home={copy.sent.home} />
		</PageFrame>
	);
}
