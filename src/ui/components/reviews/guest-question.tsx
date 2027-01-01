"use client";

import { useState } from "react";
import Link from "next/link";
import { currentQuestions } from "@/lib/reviews/actions/questions";
import { type OwnQuestion } from "@/lib/reviews/contract/types.generated";
import { type ReviewsCopy } from "@/lib/reviews/copy";
import { buttonLook, noteLook } from "./kit";
import { OpenLink } from "./open-link";
import { OwnQuestionCard, type OwnQuestionCopy } from "./own-question";
import { useLinkToken } from "./use-link-token";

/**
 * The page of one question, opened from an e-mail. Pressing the button also confirms that the mailbox belongs
 * to the person who asked; until then the question can never become public.
 */
export function GuestQuestion({
	channel,
	questions: known,
	productHrefs,
	homeHref,
	copy,
}: {
	channel: string;
	/** The question of the session that is already open here; `null` without one. */
	questions: readonly OwnQuestion[] | null;
	/** The address of a product's questions before its slug, and what follows it. */
	productHrefs: { readonly before: string; readonly anchor: string };
	homeHref: string;
	copy: OwnQuestionCopy & { access: ReviewsCopy["access"]; home: string };
}) {
	const { question: words, access } = copy;
	const [taken, forget] = useLinkToken("question");
	const link = taken?.status === "ok" ? taken : null;
	const [questions, setQuestions] = useState(known);
	const [opened, setOpened] = useState(false);
	const [refused, setInvalid] = useState(false);
	const invalid = refused || taken?.status === "invalid";
	const [failed, setFailed] = useState(false);

	if (link && !opened && !invalid) {
		return (
			<OpenLink
				channel={channel}
				purpose="question"
				token={link.token}
				words={{
					title: words.openTitle,
					text: words.openText,
					open: words.open,
					opening: access.opening,
					failed: access.failed,
				}}
				failed={failed}
				onOpened={async () => {
					const read = await currentQuestions(channel, "guest").catch(() => null);
					if (!read?.ok) return setFailed(true);
					setQuestions(read.value);
					setOpened(true);
				}}
				onInvalid={() => {
					forget();
					setInvalid(true);
				}}
			/>
		);
	}

	const [question] = questions ?? [];
	return (
		<div className="space-y-5">
			<h1 className="text-text-primary text-2xl font-extrabold tracking-[-0.03em] sm:text-3xl">
				{words.title}
			</h1>
			{question && !invalid ? (
				<>
					{opened && (
						<p role="status" className={noteLook("good")}>
							{words.confirmed}
						</p>
					)}
					<OwnQuestionCard
						channel={channel}
						door="guest"
						question={question}
						productHref={
							question.product.slug
								? `${productHrefs.before}${question.product.slug}?variant=${encodeURIComponent(
										question.product.variantId,
									)}${productHrefs.anchor}`
								: null
						}
						copy={copy}
						heading="h2"
						onQuestions={setQuestions}
						onSession={() => {
							setQuestions(null);
							setInvalid(true);
						}}
					/>
				</>
			) : (
				<>
					{questions && (
						<p role="status" className={noteLook("good")}>
							{words.state.withdrawn}
						</p>
					)}
					{invalid && (
						<p role="alert" className={noteLook("warn")}>
							{access.invalidTitle}.
						</p>
					)}
					{!questions && <p className="text-text-secondary max-w-[65ch]">{words.missing}</p>}
					<Link href={homeHref} className={buttonLook("plain")}>
						{copy.home}
					</Link>
				</>
			)}
		</div>
	);
}
