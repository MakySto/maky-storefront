import { type Metadata } from "next";
import { notFound } from "next/navigation";
import { marketHref } from "@/lib/channel-map";
import { REVIEW_ROUTES } from "@/lib/reviews/routes";
import { marketOpenGraph } from "@/lib/seo/metadata";
import { copyFor, PageFrame, PageTitle } from "@/ui/components/reviews/page-frame";

/**
 * `/sk/ako-overujeme-hodnotenia`: who may rate, how the mean is made and what is checked. The law asks for it
 * wherever ratings stand (108/2024 Z. z., § 11), and every list of ratings links here. Where the feature is
 * off, the proxy answers 404 before this page (`route-policy.ts`).
 */
type Props = { params: Promise<{ channel: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
	const { channel, copy } = await copyFor(params);
	if (!copy) return { robots: { index: false, follow: false } };
	const canonical = marketHref(channel, REVIEW_ROUTES.rules);
	return {
		title: copy.rules.title,
		description: copy.rules.meta,
		alternates: { canonical },
		openGraph: marketOpenGraph(channel, canonical),
	};
}

export default async function Page({ params }: Props) {
	const { copy } = await copyFor(params);
	if (!copy) notFound();
	const { rules } = copy;
	return (
		<PageFrame>
			<PageTitle>{rules.title}</PageTitle>
			<div className="mt-6 space-y-7">
				{rules.sections.map(({ title, paragraphs }) => (
					<section key={title}>
						<h2 className="text-text-primary text-lg font-bold">{title}</h2>
						{paragraphs.map((paragraph) => (
							<p key={paragraph} className="text-text-secondary mt-2 max-w-[70ch] leading-relaxed">
								{paragraph}
							</p>
						))}
					</section>
				))}
				<p className="text-text-secondary max-w-[70ch] leading-relaxed">{rules.report}</p>
			</div>
		</PageFrame>
	);
}
