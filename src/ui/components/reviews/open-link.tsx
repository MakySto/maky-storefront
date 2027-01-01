"use client";

import { useState, useTransition } from "react";
import { openAccess } from "@/lib/reviews/actions/access";
import { type GuestPurpose } from "@/lib/reviews/guest";
import { buttonLook, noteLook } from "./kit";

/**
 * A link from an e-mail is used only when a person presses the button. Mail programs open links on their own to
 * check them, and that must not use one up.
 */
export function OpenLink({
	channel,
	purpose,
	token,
	words,
	failed,
	onOpened,
	onInvalid,
}: {
	channel: string;
	purpose: GuestPurpose;
	token: string;
	words: { title: string; text: string; open: string; opening: string; failed: string };
	/** What comes after the link could not be read. */
	failed: boolean;
	onOpened: () => Promise<void>;
	onInvalid: () => void;
}) {
	const [unavailable, setUnavailable] = useState(false);
	const [exchanged, setExchanged] = useState(false);
	const [pending, start] = useTransition();
	const open = () =>
		start(async () => {
			setUnavailable(false);
			if (!exchanged) {
				const result = await openAccess(channel, purpose, token).catch(() => null);
				if (result && !result.ok && (result.code === "LINK_NOT_VALID" || result.code === "INVALID_REQUEST"))
					return onInvalid();
				if (!result?.ok) return setUnavailable(true);
				// The link works once. From here on only the reading behind it is repeated.
				setExchanged(true);
			}
			await onOpened();
		});
	return (
		<div>
			<h1 className="text-text-primary text-2xl font-extrabold tracking-[-0.03em] sm:text-3xl">
				{words.title}
			</h1>
			<p className="text-text-secondary mt-2 max-w-[65ch]">{words.text}</p>
			<button
				type="button"
				disabled={pending}
				onClick={open}
				className={buttonLook("main", "mt-6 min-h-12 px-8")}
			>
				{pending ? words.opening : words.open}
			</button>
			{(unavailable || failed) && !pending && (
				<p role="alert" className={noteLook("bad", "mt-4")}>
					{words.failed}
				</p>
			)}
		</div>
	);
}
