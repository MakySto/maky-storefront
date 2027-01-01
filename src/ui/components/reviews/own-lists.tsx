"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { type OwnQuestion, type OwnReview } from "@/lib/reviews/contract/types.generated";
import { failureText } from "@/lib/reviews/failure-text";
import { type Failure } from "@/lib/reviews/result";
import { buttonLook, noteLook } from "./kit";
import { OwnQuestionCard, type OwnQuestionCopy } from "./own-question";
import { OwnRating, type OwnCopy } from "./own-rating";

/** The two lists of the account. A signed-out tab keeps what is written and says what to do. */

const ACCOUNT = { as: "account" } as const;

function Ended({
	failure,
	copy,
	signInHref,
}: {
	failure: Failure;
	copy: Pick<OwnCopy, "errors">;
	signInHref: string;
}) {
	return (
		<div role="alert" className={noteLook("warn", "space-y-3")}>
			<p>{failureText(failure, copy.errors)}</p>
			{/* A new tab: this one keeps what is written. */}
			<a href={signInHref} target="_blank" rel="noopener" className={buttonLook("plain")}>
				{copy.errors.signInButton}
			</a>
		</div>
	);
}

export function OwnRatings({
	channel,
	reviews,
	photosOn,
	editable,
	uploadHref,
	signInHref,
	copy,
}: {
	channel: string;
	reviews: readonly OwnReview[];
	photosOn: boolean;
	editable: boolean;
	uploadHref: string;
	signInHref: string;
	copy: OwnCopy;
}) {
	const router = useRouter();
	const [ended, setEnded] = useState<Failure | null>(null);
	return (
		<div className="space-y-4">
			{ended && <Ended failure={ended} copy={copy} signInHref={signInHref} />}
			{reviews.map((review) => (
				<OwnRating
					key={review.id}
					channel={channel}
					door={ACCOUNT}
					review={review}
					title={
						review.kind === "shop"
							? copy.account.shop
							: review.kind === "part"
								? [copy.sent.kind.part, review.partLabel].filter(Boolean).join(" ")
								: [review.product?.name, review.product?.variantName].filter(Boolean).join(" · ")
					}
					dictionary={null}
					photosOn={photosOn}
					editable={editable}
					uploadHref={uploadHref}
					copy={copy}
					onChanged={() => {
						setEnded(null);
						router.refresh();
					}}
					onSession={setEnded}
				/>
			))}
		</div>
	);
}

export function OwnQuestions({
	channel,
	questions: initial,
	productBase,
	anchor,
	signInHref,
	copy,
}: {
	channel: string;
	questions: readonly OwnQuestion[];
	/** The address of a product without its slug. */
	productBase: string;
	anchor: string;
	signInHref: string;
	copy: OwnQuestionCopy;
}) {
	const [questions, setQuestions] = useState(initial);
	const [ended, setEnded] = useState<Failure | null>(null);
	return (
		<div className="space-y-4">
			{ended && <Ended failure={ended} copy={copy} signInHref={signInHref} />}
			{questions.map((question) => (
				<OwnQuestionCard
					key={question.id}
					channel={channel}
					door="account"
					question={question}
					productHref={
						question.product.slug
							? `${productBase}${question.product.slug}?variant=${encodeURIComponent(
									question.product.variantId,
								)}#${anchor}`
							: null
					}
					copy={copy}
					onQuestions={(next) => {
						setEnded(null);
						// An answer to one command need not hold the whole list.
						setQuestions((before) => before.map((each) => next.find(({ id }) => id === each.id) ?? each));
					}}
					onSession={setEnded}
				/>
			))}
		</div>
	);
}
