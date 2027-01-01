"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type PublicQuestion } from "@/lib/reviews/contract/types.generated";
import { filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { type ShownQuestion } from "@/lib/reviews/fit-answers";
import { cn } from "@/lib/utils";
import { BuyerAnswer } from "./buyer-answer";
import { AskForm, type AskCopy, type AskContext } from "./ask-form";
import { buttonLook, TEXT_BUTTON } from "./kit";
import { PostActions } from "./post-actions";

export type QuestionsCopy = AskCopy & Pick<ReviewsCopy, "questions" | "list" | "report">;

const FIRST = 5;
const idOf = (question: PublicQuestion) => `otazka-${question.id}`;

const onAddress = (notify: () => void) => {
	window.addEventListener("hashchange", notify);
	return () => window.removeEventListener("hashchange", notify);
};

/** Which variant had its whole list open in this tab, so that "back" returns to the same place. */
const OPEN_LIST = "maky-questions-open";
const wasOpen = (variantId: string): boolean => {
	try {
		return sessionStorage.getItem(OPEN_LIST) === variantId;
	} catch {
		return false;
	}
};
const keepOpen = (variantId: string): void => {
	try {
		sessionStorage.setItem(OPEN_LIST, variantId);
	} catch {
		// A browser that keeps nothing. The list is only shorter after a return.
	}
};

/** The answered questions of one variant and the way to ask another. */
export function QuestionList({
	questions,
	state,
	community,
	signInHref,
	copy,
	...context
}: AskContext & {
	questions: readonly ShownQuestion[];
	/** "unavailable": the answers could not be read. Asking still works. */
	state: "ok" | "unavailable";
	/** Whether people who bought this may add their own experience under our answer. */
	community: boolean;
	signInHref: string;
	copy: QuestionsCopy;
}) {
	const [asking, setAsking] = useState(false);
	const { variantId } = context.product;
	/** A question somebody was sent a link to, wherever in the list it stands. */
	const linked = useSyncExternalStore(
		onAddress,
		() => questions.find((question) => window.location.hash === `#${idOf(question)}`)?.id ?? null,
		() => null,
	);
	const returned = useSyncExternalStore(
		onAddress,
		() => wasOpen(variantId),
		() => false,
	);
	const [opening, setAll] = useState(false);
	const all = opening || returned || linked !== null;
	/** The answer opened from the form, so there is a way back to the unfinished question. */
	const [opened, setOpened] = useState<string | null>(null);
	const askRef = useRef<HTMLDivElement>(null);
	const openRef = useRef<HTMLButtonElement>(null);
	const shown = all ? questions : questions.slice(0, FIRST);

	useEffect(() => {
		if (opened) document.getElementById(opened)?.focus();
	}, [opened]);

	useEffect(() => {
		if (!linked) return;
		const target = document.getElementById(`otazka-${linked}`);
		target?.scrollIntoView();
		target?.focus({ preventScroll: true });
	}, [linked]);

	const backToForm = () => {
		setOpened(null);
		askRef.current?.querySelector("textarea")?.focus();
	};

	return (
		<div>
			{questions.length > 0 ? (
				<ul>
					{shown.map((question) => (
						<li
							key={question.id}
							id={idOf(question)}
							tabIndex={-1}
							className="border-border-subtle scroll-mt-(--header-offset) border-b py-5 first:pt-0 last:border-b-0 focus:outline-hidden"
						>
							<h3 className="text-text-primary max-w-[72ch] leading-snug font-semibold text-pretty break-words">
								{question.question}
							</h3>
							{question.otherCar && (
								<p className="text-text-secondary mt-2 max-w-[72ch] text-sm leading-relaxed">
									{filled(copy.questions.otherCar, { vehicle: question.otherCar })}
								</p>
							)}
							{question.answers.map((answer) => (
								<div
									key={answer.id}
									className={cn(
										"mt-3 max-w-[72ch] border-l-2 pl-4",
										answer.by === "maky" ? "border-brand" : "border-border-default",
									)}
								>
									<p
										className={cn(
											"text-sm font-semibold",
											answer.by === "maky" ? "text-brand" : "text-text-secondary",
										)}
									>
										{answer.by === "maky" ? copy.questions.store : copy.questions.buyer}
									</p>
									<p className="text-text-primary mt-1 leading-relaxed break-words whitespace-pre-line">
										{answer.text}
									</p>
									{answer.basis?.vehicle && (
										<p className="text-text-secondary mt-1 text-sm">
											{filled(copy.questions.forCar, { vehicle: answer.basis.vehicle })}
										</p>
									)}
									<PostActions
										channel={context.channel}
										post={{ type: "answer", id: answer.id }}
										helpful={answer.helpful}
										copy={copy}
									/>
								</div>
							))}
							{community && !question.otherCar && (
								<BuyerAnswer
									channel={context.channel}
									questionId={question.id}
									variantId={context.product.variantId}
									signInHref={signInHref}
									copy={copy}
								/>
							)}
							{opened === idOf(question) && asking && (
								<button type="button" onClick={backToForm} className={TEXT_BUTTON}>
									{copy.ask.back}
								</button>
							)}
						</li>
					))}
				</ul>
			) : (
				<p className="text-text-secondary max-w-[72ch] leading-relaxed">
					{state === "ok" ? copy.questions.empty : copy.questions.unavailable}
				</p>
			)}

			{!all && questions.length > FIRST && (
				<button
					type="button"
					onClick={() => {
						keepOpen(variantId);
						setAll(true);
					}}
					className={buttonLook("plain", "mt-4 w-full sm:w-auto")}
				>
					{copy.questions.more}
				</button>
			)}

			<div ref={askRef} className={asking ? "border-border-subtle mt-6 border-t pt-6" : "mt-5"}>
				{asking ? (
					<AskForm
						{...context}
						copy={copy}
						questions={questions}
						onOpenAnswer={(question) => {
							setAll(true);
							setOpened(idOf(question));
						}}
						onClose={() => {
							setAsking(false);
							requestAnimationFrame(() => openRef.current?.focus());
						}}
					/>
				) : (
					<button ref={openRef} type="button" onClick={() => setAsking(true)} className={buttonLook("plain")}>
						{copy.ask.open}
					</button>
				)}
			</div>
		</div>
	);
}
