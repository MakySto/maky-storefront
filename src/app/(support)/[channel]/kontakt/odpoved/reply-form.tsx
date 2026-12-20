"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { CheckCircle2, Send } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import type { ReplyCopy } from "./copy";
import { sendReply, type ReplyResult } from "./actions";
import { MAX_REPLY, REPLY_TOKEN } from "./validation";

type Props = { channel: string; copy: ReplyCopy; enabled: boolean };

const subscribe = () => () => {};

// The fragment is unavailable during server render and hydration. Mount a
// fresh editor only in the browser so the random id is unique per visit.
export function ReplyForm(props: Props) {
	const hydrated = useSyncExternalStore(
		subscribe,
		() => true,
		() => false,
	);
	return hydrated ? <Editor {...props} /> : null;
}

function Editor({ channel, copy, enabled }: Props) {
	const [ticket, setTicket] = useState(() => {
		const token = window.location.hash.slice(1);
		return enabled && REPLY_TOKEN.test(token) ? { token, submissionId: crypto.randomUUID() } : null;
	});
	// After a reload the fragment is gone on purpose; say so instead of calling the link spent.
	const [openedFromLink] = useState(() => window.location.hash.length > 1);
	const [status, setStatus] = useState<"editing" | "sending" | ReplyResult>("editing");
	const [message, setMessage] = useState("");
	const feedback = useRef<HTMLParagraphElement>(null);

	useEffect(() => {
		// Pass null so the App Router adopts the clean URL. Reusing the existing
		// state would let a later server action restore the original fragment.
		window.history.replaceState(null, "", window.location.pathname);
		// If another email link opens in the same tab, do not mix the current
		// draft or id with that new capability.
		const reopen = () => {
			if (window.location.hash) window.location.reload();
		};
		window.addEventListener("hashchange", reopen);
		return () => window.removeEventListener("hashchange", reopen);
	}, []);

	useEffect(() => {
		feedback.current?.focus();
	}, [status]);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!ticket || status === "sending" || window.location.hash) return;
		if (!message.trim()) {
			setStatus("invalid");
			return;
		}
		setStatus("sending");
		const { token, submissionId } = ticket;
		try {
			const result = await sendReply(channel, token, submissionId, message);
			if (result === "received") {
				setTicket(null);
				setMessage("");
			}
			setStatus(result);
		} catch {
			// A browser-to-storefront timeout can also happen AFTER persistence.
			// Keep the text, submissionId and token together for an exact retry.
			setStatus("unavailable");
		}
	}

	if (!enabled) return <p>{copy.off}</p>;
	if (status === "received") {
		return (
			<p
				tabIndex={-1}
				ref={feedback}
				role="status"
				className="bg-surface-secondary flex items-start gap-3 rounded-sm p-4"
			>
				<CheckCircle2 className="text-copper-600 shrink-0" aria-hidden />
				{copy.received}
			</p>
		);
	}
	if (!ticket) return <p role="alert">{openedFromLink ? copy.badLink : copy.noLink}</p>;
	const pending = status === "sending";
	const alert = status !== "editing" && status !== "sending" ? copy[status] : null;
	return (
		<form onSubmit={submit}>
			<p className="text-text-secondary mb-6 leading-relaxed">{copy.hint}</p>
			<label className="mb-2 block text-sm font-semibold" htmlFor="support-reply">
				{copy.label}
			</label>
			<textarea
				id="support-reply"
				required
				value={message}
				onChange={({ target }) => {
					setMessage(target.value);
					if (status === "invalid") setStatus("editing");
				}}
				aria-invalid={status === "invalid"}
				aria-describedby={alert ? "reply-error" : undefined}
				autoComplete="off"
				maxLength={MAX_REPLY}
				readOnly={pending || status === "badLink"}
				rows={7}
				className="border-border-default focus-visible:ring-focus-ring block w-full resize-y rounded-xs border p-3 text-base focus-visible:ring-2"
			/>
			<p className="text-text-secondary mt-2 text-end text-xs tabular-nums">
				{message.length} / {MAX_REPLY}
			</p>
			{alert && (
				<p
					className="text-destructive mb-4 text-sm"
					role="alert"
					tabIndex={-1}
					ref={feedback}
					id="reply-error"
				>
					{alert}
				</p>
			)}
			<Button
				type="submit"
				className="mt-2 min-h-12 w-full sm:w-auto sm:px-7"
				disabled={pending || status === "badLink"}
				aria-busy={pending}
			>
				<Send size={17} aria-hidden />
				{pending ? copy.sending : copy.send}
			</Button>
		</form>
	);
}
