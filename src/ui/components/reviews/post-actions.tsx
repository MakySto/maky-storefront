"use client";

import { useId, useRef, useState, useTransition } from "react";
import { ThumbsUp } from "lucide-react";
import { markHelpful, reportPost, type Post } from "@/lib/reviews/actions/signals";
import { filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { cn } from "@/lib/utils";
import { Dialog } from "./dialog";
import { buttonLook, FIELD, noteLook, TEXT_BUTTON, TICK } from "./kit";

type Reason = keyof ReviewsCopy["report"]["reasons"];

/** "Pomohlo mi" and "Nahlásiť" under a review or an answer. */
export function PostActions({
	channel,
	post,
	helpful,
	copy,
	className,
}: {
	channel: string;
	post: Post;
	helpful: number;
	copy: Pick<ReviewsCopy, "list" | "report">;
	className?: string;
}) {
	const [votes, setVotes] = useState(helpful);
	const [mine, setMine] = useState(false);
	const [failed, setFailed] = useState(false);
	const [reporting, setReporting] = useState(false);
	const [pending, start] = useTransition();

	const vote = () =>
		start(async () => {
			const result = await markHelpful(channel, post, !mine).catch(() => null);
			setFailed(!result?.ok);
			if (!result?.ok) return;
			setMine(!mine);
			setVotes(result.value);
		});

	return (
		<div className={cn("flex flex-wrap items-center gap-x-5", className)}>
			<button
				type="button"
				onClick={vote}
				disabled={pending}
				aria-pressed={mine}
				className={cn(
					TEXT_BUTTON,
					"no-underline hover:underline",
					mine && "text-status-success font-semibold",
				)}
			>
				<ThumbsUp className={cn("size-4", mine && "fill-current")} aria-hidden />
				{votes > 0 ? filled(copy.list.helpfulCount, { count: votes }) : copy.list.helpful}
			</button>
			<button
				type="button"
				onClick={() => setReporting(true)}
				className={cn(TEXT_BUTTON, "text-text-secondary font-normal")}
			>
				{copy.list.report}
			</button>
			{failed && (
				<p role="alert" className="text-status-danger w-full text-sm">
					{copy.list.helpfulFailed}
				</p>
			)}
			{reporting && (
				<ReportDialog channel={channel} post={post} copy={copy} onClose={() => setReporting(false)} />
			)}
		</div>
	);
}

function ReportDialog({
	channel,
	post,
	copy: { report, list },
	onClose,
}: {
	channel: string;
	post: Post;
	copy: Pick<ReviewsCopy, "list" | "report">;
	onClose: () => void;
}) {
	const id = useId();
	const note = useRef<HTMLTextAreaElement>(null);
	const [reason, setReason] = useState<Reason | null>(null);
	const [state, setState] = useState<"idle" | "done" | "failed">("idle");
	const [pending, start] = useTransition();

	const send = () =>
		start(async () => {
			if (!reason) return;
			const result = await reportPost(channel, post, { reason, note: note.current?.value ?? "" }).catch(
				() => null,
			);
			setState(result?.ok ? "done" : "failed");
		});

	return (
		<Dialog title={report.title} closeLabel={list.close} onClose={onClose}>
			{state === "done" ? (
				<p role="status" className={noteLook("good")}>
					{report.done}
				</p>
			) : (
				<form action={send} className="space-y-4">
					<fieldset>
						<legend className="sr-only">{report.title}</legend>
						{Object.entries(report.reasons).map(([key, name]) => (
							<label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
								<input
									type="radio"
									name={`${id}-reason`}
									checked={reason === key}
									onChange={() => setReason(key as Reason)}
									className={cn(TICK, "rounded-full")}
								/>
								{name}
							</label>
						))}
					</fieldset>
					<label className="block text-sm font-medium">
						{report.note}
						<textarea ref={note} rows={2} maxLength={500} className={cn(FIELD, "mt-1 font-normal")} />
					</label>
					{state === "failed" && (
						<p role="alert" className="text-status-danger text-sm">
							{report.failed}
						</p>
					)}
					<div className="flex flex-wrap gap-3">
						<button type="submit" disabled={!reason || pending} className={buttonLook("main")}>
							{pending ? report.sending : report.send}
						</button>
						<button type="button" onClick={onClose} className={buttonLook("plain")}>
							{report.cancel}
						</button>
					</div>
				</form>
			)}
		</Dialog>
	);
}
