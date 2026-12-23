"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { unsubscribe } from "@/lib/reviews/actions/access";
import { type ReviewsCopy } from "@/lib/reviews/copy";
import { buttonLook, noteLook } from "./kit";
import { useLinkToken } from "./use-link-token";

/** Opening the link changes nothing; one press of the button ends the invitations. */
export function Unsubscribe({
	homeHref,
	home,
	copy,
}: {
	homeHref: string;
	home: string;
	copy: ReviewsCopy["unsubscribe"];
}) {
	const [link] = useLinkToken();
	const [state, setState] = useState<"idle" | "done" | "invalid" | "failed">("idle");
	const [pending, start] = useTransition();
	const doneRef = useRef<HTMLHeadingElement>(null);

	useEffect(() => {
		if (state === "done") doneRef.current?.focus();
	}, [state]);

	if (state === "done") {
		return (
			<>
				<h1
					ref={doneRef}
					tabIndex={-1}
					className="text-text-primary text-2xl font-extrabold focus:outline-hidden"
				>
					{copy.doneTitle}
				</h1>
				<p className="text-text-secondary mt-2 max-w-[65ch]">{copy.done}</p>
				<Link href={homeHref} className={buttonLook("plain", "mt-6")}>
					{home}
				</Link>
			</>
		);
	}

	return (
		<>
			<h1 className="text-text-primary text-2xl font-extrabold tracking-[-0.03em] sm:text-3xl">
				{copy.title}
			</h1>
			<p className="text-text-secondary mt-2 max-w-[65ch]">{copy.text}</p>
			<button
				type="button"
				disabled={pending}
				onClick={() =>
					start(async () => {
						if (!link) return setState("invalid");
						// The token of an invitation has a dot of its own.
						const result = await unsubscribe(link.join(".")).catch(() => null);
						setState(
							result?.ok
								? "done"
								: result && (result.code === "LINK_NOT_VALID" || result.code === "INVALID_REQUEST")
									? "invalid"
									: "failed",
						);
					})
				}
				className={buttonLook("main", "mt-6 min-h-12 px-8")}
			>
				{pending ? copy.working : copy.confirm}
			</button>
			{(state === "invalid" || state === "failed") && !pending && (
				<p role="alert" className={noteLook(state === "invalid" ? "warn" : "bad", "mt-4")}>
					{copy[state]}
				</p>
			)}
		</>
	);
}
