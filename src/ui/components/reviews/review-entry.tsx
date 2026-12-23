"use client";

import { useState } from "react";
import { BadgeCheck } from "lucide-react";
import { type PublicReview } from "@/lib/reviews/contract/types.generated";
import { filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { answerWords } from "@/lib/reviews/labels";
import { photoSrc } from "@/lib/reviews/routes";
import { Stars } from "@/ui/components/product/star-rating";
import { PhotoViewer } from "./photo-viewer";
import { PostActions } from "./post-actions";

export type EntryCopy = Pick<
	ReviewsCopy,
	"list" | "stars" | "parts" | "report" | "dictionary" | "locale" | "aspect"
>;

const day = (at: string, locale: string): string =>
	// The day in the shop's own time zone, so the server and every browser write the same one.
	new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Europe/Bratislava" }).format(
		new Date(at),
	);

/** One post of a customer with a verified purchase. */
export function ReviewEntry({
	review,
	channel,
	copy,
	context,
	sameVariant,
}: {
	review: PublicReview;
	channel: string;
	copy: EntryCopy;
	context: "own" | "part" | "shop";
	sameVariant: boolean;
}) {
	const [open, setOpen] = useState<number | null>(null);
	const [original, setOriginal] = useState(false);
	const translated = Boolean(review.translation) && !original;
	const author = review.author ?? copy.list.anonymous;
	const about =
		context === "part"
			? [copy.parts.context, review.vehicle, sameVariant ? copy.parts.thisSet : copy.parts.otherSet]
			: context === "shop"
				? []
				: [review.product?.variantName, review.vehicle];
	const answers = review.answers.flatMap((answer) => answerWords(copy, answer) ?? []);
	const aspects = Object.entries(copy.aspect).flatMap(([key, name]) => {
		const stars = review.aspects[key as keyof typeof review.aspects];
		return stars ? [{ name, stars }] : [];
	});

	return (
		<article>
			<header className="flex flex-wrap items-center gap-x-3 gap-y-1">
				<Stars value={review.stars} className="text-base" />
				<span className="sr-only">{filled(copy.stars.outOf, { value: review.stars })}</span>
				<span className="text-text-primary font-semibold break-words">{author}</span>
				<span className="text-status-success inline-flex items-center gap-1 text-sm font-medium">
					<BadgeCheck className="size-4" aria-hidden />
					{copy.list.verified}
				</span>
				<span className="text-text-secondary text-sm">
					<time dateTime={review.publishedAt}>{day(review.publishedAt, copy.locale)}</time>
					{review.editedAt && <> · {filled(copy.list.edited, { date: day(review.editedAt, copy.locale) })}</>}
				</span>
			</header>

			{about.some(Boolean) && (
				<p className="text-text-secondary mt-1 text-sm break-words">{about.filter(Boolean).join(" · ")}</p>
			)}

			{review.text ? (
				<>
					<p
						lang={translated ? copy.locale : review.language}
						className="text-text-primary mt-3 max-w-[72ch] leading-relaxed break-words whitespace-pre-line"
					>
						{translated ? review.translation : review.text}
					</p>
					{review.translation && (
						<p className="text-text-secondary mt-1 flex flex-wrap items-center gap-x-3 text-sm">
							{translated && <span>{copy.list.translated}</span>}
							<button
								type="button"
								onClick={() => setOriginal(translated)}
								className="focus-visible:ring-ring inline-flex min-h-11 items-center underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden"
							>
								{translated ? copy.list.showOriginal : copy.list.showTranslation}
							</button>
						</p>
					)}
				</>
			) : (
				<p className="text-text-tertiary mt-3 text-sm">{copy.list.noText}</p>
			)}

			{review.photos.length > 0 && (
				<ul className="mt-3 flex flex-wrap gap-2">
					{review.photos.map((photo, index) => (
						<li key={photo.id}>
							<button
								type="button"
								onClick={() => setOpen(index)}
								aria-label={filled(copy.list.openPhoto, { position: index + 1 })}
								className="border-border-subtle focus-visible:ring-ring block overflow-hidden rounded-xs border focus-visible:ring-2 focus-visible:outline-hidden"
							>
								{/* Not next/image: its cache would keep a photo that has been taken down. */}
								{/* eslint-disable-next-line @next/next/no-img-element */}
								<img
									src={photoSrc(photo.id, "thumb")}
									alt={photo.alt ?? filled(copy.list.photo, { position: index + 1 })}
									width={112}
									height={84}
									loading="lazy"
									decoding="async"
									className="bg-surface-muted h-21 w-28 object-cover"
								/>
							</button>
						</li>
					))}
				</ul>
			)}

			{(answers.length > 0 || aspects.length > 0) && (
				<dl className="text-text-secondary mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
					{answers.map(({ question, answer }) => (
						<div key={question} className="flex gap-1.5">
							<dt>{question}:</dt>
							<dd className="text-text-primary font-medium">{answer}</dd>
						</div>
					))}
					{aspects.map(({ name, stars }) => (
						<div key={name} className="flex gap-1.5">
							<dt>{name}:</dt>
							<dd className="text-text-primary font-medium">{filled(copy.stars.outOf, { value: stars })}</dd>
						</div>
					))}
				</dl>
			)}

			{review.reply && (
				<div className="bg-surface-muted mt-4 max-w-[72ch] rounded-xs px-4 py-3">
					<p className="text-brand text-sm font-semibold">
						{copy.list.reply}{" "}
						<time dateTime={review.reply.at} className="text-text-secondary font-normal">
							{day(review.reply.at, copy.locale)}
						</time>
					</p>
					<p className="text-text-primary mt-1 text-sm leading-relaxed break-words whitespace-pre-line">
						{review.reply.text}
					</p>
				</div>
			)}

			<PostActions
				channel={channel}
				post={{ type: "review", id: review.id }}
				helpful={review.helpful}
				copy={copy}
				className="mt-2"
			/>

			{open !== null && (
				<PhotoViewer photos={review.photos} start={open} copy={copy.list} onClose={() => setOpen(null)} />
			)}
		</article>
	);
}
