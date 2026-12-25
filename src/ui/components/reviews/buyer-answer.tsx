"use client";

import { useId, useState, useTransition } from "react";
import Link from "next/link";
import { answerAsBuyer } from "@/lib/reviews/actions/questions";
import { type FailureCode } from "@/lib/reviews/result";
import { filled } from "@/lib/reviews/copy";
import { lengthOf } from "@/lib/reviews/draft";
import { failureText } from "@/lib/reviews/failure-text";
import { Dialog } from "./dialog";
import { Field } from "./field";
import { buttonLook, FIELD, LINK, noteLook, TEXT_BUTTON } from "./kit";
import { type QuestionsCopy } from "./question-list";

const LIMIT = 2_000;

/** What somebody who has the product knows from using it. Our own answer always stays above it. */
export function BuyerAnswer({
	channel,
	questionId,
	variantId,
	signInHref,
	copy: { errors, list, questions },
}: {
	channel: string;
	questionId: string;
	variantId: string;
	signInHref: string;
	copy: QuestionsCopy;
}) {
	const id = useId();
	const [open, setOpen] = useState(false);
	const [text, setText] = useState("");
	const [wrong, setWrong] = useState<string>();
	const [failed, setFailed] = useState<{ code: FailureCode; words: string } | null>(null);
	const [sent, setSent] = useState(false);
	const [pending, start] = useTransition();

	const send = () => {
		const typed = text.trim();
		const problem = !typed
			? errors.required
			: lengthOf(typed) > LIMIT
				? filled(errors.tooLong, { max: LIMIT })
				: undefined;
		setWrong(problem);
		setFailed(null);
		if (problem) return;
		start(async () => {
			const result = await answerAsBuyer(channel, { id: questionId, variantId, text: typed }).catch(
				() => null,
			);
			if (result?.ok) return setSent(true);
			const code = result?.code ?? "UNAVAILABLE";
			setFailed({
				code,
				words:
					code === "SIGNED_OUT"
						? questions.buyerSignIn
						: code === "CHOICE_NOT_ALLOWED"
							? questions.buyerOnly
							: result
								? failureText(result, errors)
								: errors.again,
			});
		});
	};

	return (
		<>
			<button type="button" onClick={() => setOpen(true)} className={TEXT_BUTTON}>
				{questions.buyerAnswer}
			</button>
			{open && (
				<Dialog title={questions.buyerTitle} closeLabel={list.close} onClose={() => setOpen(false)}>
					{sent ? (
						<p role="status" className={noteLook("good")}>
							{questions.buyerDone}
						</p>
					) : (
						<form action={send} noValidate className="space-y-4">
							<Field id={id} label={questions.buyerTitle} hint={questions.buyerHint} error={wrong}>
								{(props) => (
									<textarea
										{...props}
										rows={4}
										value={text}
										onChange={(event) => setText(event.target.value)}
										className={FIELD}
									/>
								)}
							</Field>
							{failed && (
								<p role="alert" className={noteLook("bad")}>
									{failed.words}{" "}
									{failed.code === "SIGNED_OUT" && (
										<Link href={signInHref} className={LINK}>
											{errors.signInButton}
										</Link>
									)}
								</p>
							)}
							<button type="submit" disabled={pending} className={buttonLook("main")}>
								{questions.buyerSend}
							</button>
						</form>
					)}
				</Dialog>
			)}
		</>
	);
}
