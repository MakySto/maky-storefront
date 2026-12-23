"use client";

import { useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import {
	acceptQuestionWording,
	currentQuestions,
	followUpQuestion,
	withdrawQuestion,
	type QuestionDoor,
} from "@/lib/reviews/actions/questions";
import { type OwnQuestion } from "@/lib/reviews/contract/types.generated";
import { proposalOf } from "@/lib/reviews/proposal";
import { filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { lengthOf } from "@/lib/reviews/draft";
import { failureText } from "@/lib/reviews/failure-text";
import { type Failure, type Result } from "@/lib/reviews/result";
import { cn } from "@/lib/utils";
import { Field } from "./field";
import { buttonLook, FIELD, noteLook, TEXT_BUTTON, TICK } from "./kit";

const LIMIT = 2_000;

export type OwnQuestionCopy = Pick<ReviewsCopy, "question" | "errors" | "locale">;

const LOOK = {
	waiting: "bg-status-warning-bg text-status-warning",
	"asked-back": "bg-status-info-bg text-status-info",
	answered: "bg-status-success-bg text-status-success",
	published: "bg-status-success-bg text-status-success",
	closed: "bg-surface-muted text-text-secondary",
	withdrawn: "bg-surface-muted text-text-secondary",
} as const;

/**
 * One question of its author: the whole conversation, what of it is public, and the ways to change that. What
 * the shop wrote privately stands here and in the e-mail, never on the page of the product.
 */
export function OwnQuestionCard({
	channel,
	door,
	question,
	productHref,
	copy,
	heading: Heading = "h3",
	onQuestions,
	onSession,
}: {
	channel: string;
	door: QuestionDoor;
	question: OwnQuestion;
	productHref: string | null;
	copy: OwnQuestionCopy;
	heading?: "h2" | "h3";
	/** The questions as they are after a change. */
	onQuestions: (questions: readonly OwnQuestion[]) => void;
	onSession: (failure: Failure) => void;
}) {
	const { question: words, errors, locale } = copy;
	const id = useId();
	const field = useRef<HTMLTextAreaElement>(null);
	const [text, setText] = useState("");
	const tooLong = lengthOf(text) > LIMIT ? filled(errors.tooLong, { max: LIMIT }) : undefined;
	const [confirming, setConfirming] = useState(false);
	const [note, setNote] = useState<{ good: boolean; text: string } | null>(null);
	const [pending, start] = useTransition();
	const date = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "Europe/Bratislava" });

	const refused = (result: Failure | null) => {
		if (result && (result.code === "SESSION_ENDED" || result.code === "SIGNED_OUT")) return onSession(result);
		setNote({ good: false, text: result ? failureText(result, errors) : errors.again });
	};

	const run = (command: () => Promise<Result<readonly OwnQuestion[]>>, after: () => void) =>
		start(async () => {
			setNote(null);
			const result = await command().catch(() => null);
			if (result?.ok) {
				after();
				return onQuestions(result.value);
			}
			refused(result);
		});

	const proposal = proposalOf(question);

	/** Consent to the wording on the screen. When it is no longer the current one, the new one is shown first. */
	const accept = (seen: { readonly text: string; readonly revision: number }) =>
		start(async () => {
			setNote(null);
			const result = await acceptQuestionWording(channel, door, {
				id: question.id,
				proposalRevision: seen.revision,
			}).catch(() => null);
			if (result?.ok) {
				setNote({ good: true, text: words.accepted });
				return onQuestions(result.value);
			}
			if (result?.code !== "VERSION_CONFLICT") return refused(result);
			const read = await currentQuestions(channel, door).catch(() => null);
			if (!read?.ok) return refused(read);
			const now = read.value.find(({ id: each }) => each === question.id);
			setNote({ good: false, text: now && proposalOf(now) ? words.proposalChanged : words.proposalGone });
			onQuestions(read.value);
		});

	const conversation = [
		{ at: question.askedAt, from: "customer" as const, text: question.question },
		...question.messages,
	];

	return (
		<article className="border-border-subtle rounded-sm border p-4 sm:p-5">
			<header className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
				<Heading className="text-text-primary min-w-0 font-semibold break-words">
					{[question.product.name, question.product.variantName].filter(Boolean).join(" · ")}
				</Heading>
				<span className={cn("rounded-xs px-2 py-0.5 text-xs font-semibold", LOOK[question.state])}>
					{proposal ? words.consent : words.state[question.state]}
				</span>
			</header>
			{question.vehicle && <p className="text-text-secondary mt-1 text-sm">{question.vehicle}</p>}

			<ol className="mt-4 space-y-4">
				{conversation.map(({ at, from, text: message }, index) => (
					<li
						key={`${at}-${index}`}
						className={cn("border-l-2 pl-4", from === "team" ? "border-brand" : "border-border-default")}
					>
						<p className="text-text-secondary text-xs">
							<span className="text-text-primary font-semibold">
								{from === "team" ? words.team : words.you}
							</span>{" "}
							<time dateTime={at}>{date.format(new Date(at))}</time>
						</p>
						<p className="text-text-primary mt-1 max-w-[72ch] break-words whitespace-pre-line">{message}</p>
					</li>
				))}
			</ol>

			{proposal && (
				<div className={noteLook("info", "mt-4 space-y-3")}>
					<div>
						<p className="font-semibold">{words.proposalTitle}</p>
						<p className="text-text-primary mt-1 break-words whitespace-pre-line">{proposal.text}</p>
					</div>
					<button
						type="button"
						disabled={pending}
						onClick={() => accept(proposal)}
						className={buttonLook("main")}
					>
						{words.accept}
					</button>
				</div>
			)}

			{question.publicQuestion && (
				<div className={noteLook("plain", "mt-4 space-y-1")}>
					<p className="text-text-primary font-semibold">{words.publicTitle}</p>
					<p className="text-text-primary break-words whitespace-pre-line">{question.publicQuestion}</p>
					{question.publicAnswer && (
						<p className="break-words whitespace-pre-line">
							<span className="font-semibold">{words.proposalAnswer}:</span> {question.publicAnswer}
						</p>
					)}
				</div>
			)}

			<form
				className="mt-5 space-y-3"
				onSubmit={(event) => {
					event.preventDefault();
					if (!text.trim() || tooLong) return field.current?.focus();
					run(
						() => followUpQuestion(channel, door, { id: question.id, text }),
						() => setText(""),
					);
				}}
			>
				<Field id={`${id}-text`} label={words.followUp} error={tooLong}>
					{(props) => (
						<textarea
							{...props}
							ref={field}
							rows={3}
							value={text}
							onChange={(event) => setText(event.target.value)}
							className={FIELD}
						/>
					)}
				</Field>
				<button
					type="submit"
					disabled={pending}
					className={buttonLook(question.state === "asked-back" && !proposal ? "main" : "plain")}
				>
					{pending ? words.sending : words.send}
				</button>
			</form>

			<label className="mt-4 flex min-h-11 cursor-pointer items-start gap-3 py-1.5 text-sm">
				<input
					type="checkbox"
					checked={question.mayPublish}
					disabled={pending}
					onChange={(event) => {
						const mayPublish = event.target.checked;
						run(
							() => followUpQuestion(channel, door, { id: question.id, mayPublish }),
							() => setNote({ good: true, text: words.permissionSaved }),
						);
					}}
					className={cn(TICK, "mt-0.5")}
				/>
				<span className="text-text-primary">{words.permission}</span>
			</label>

			{note && (
				<p role={note.good ? "status" : "alert"} className={noteLook(note.good ? "good" : "bad", "mt-3")}>
					{note.text}
				</p>
			)}

			{confirming ? (
				<div className={noteLook("warn", "mt-4")}>
					<p>{words.withdrawConfirm}</p>
					<div className="mt-3 flex flex-wrap gap-3">
						<button
							type="button"
							disabled={pending}
							onClick={() =>
								run(
									() => withdrawQuestion(channel, door, question.id),
									() => setConfirming(false),
								)
							}
							className={buttonLook("plain")}
						>
							{words.withdrawYes}
						</button>
						<button
							type="button"
							autoFocus
							onClick={() => setConfirming(false)}
							className={buttonLook("plain")}
						>
							{words.withdrawNo}
						</button>
					</div>
				</div>
			) : (
				<div className="mt-2 flex flex-wrap gap-x-5">
					{productHref && (
						<Link href={productHref} className={TEXT_BUTTON}>
							{words.product}
						</Link>
					)}
					<button
						type="button"
						onClick={() => setConfirming(true)}
						className={cn(TEXT_BUTTON, "text-text-secondary")}
					>
						{words.withdraw}
					</button>
				</div>
			)}
		</article>
	);
}
