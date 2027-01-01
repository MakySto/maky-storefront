"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { requestAccess } from "@/lib/reviews/actions/access";
import { type ReviewsCopy } from "@/lib/reviews/copy";
import { failureText } from "@/lib/reviews/failure-text";
import { Field } from "./field";
import { buttonLook, FIELD, noteLook, TEXT_BUTTON } from "./kit";

/** The number of an order and its e-mail bring a link, never the order. The answer is always the same. */
export function AccessRequest({
	channel,
	taken,
	copy: { access, errors },
}: {
	channel: string;
	/** Whose new ratings are taken now. Whatever it is, the link still opens a rating that was given. */
	taken: "all" | "signed-in" | "none";
	copy: Pick<ReviewsCopy, "access" | "errors">;
}) {
	const id = useId();
	const form = useRef<HTMLFormElement>(null);
	const sentRef = useRef<HTMLHeadingElement>(null);
	const [wrong, setWrong] = useState<Partial<Record<"order" | "email", string>>>({});
	const [failed, setFailed] = useState<string | null>(null);
	const [sent, setSent] = useState(false);
	const [pending, start] = useTransition();

	useEffect(() => {
		if (sent) sentRef.current?.focus();
	}, [sent]);

	const point = (problems: typeof wrong) => {
		setWrong(problems);
		const first = problems.order ? "order" : problems.email ? "email" : null;
		if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
		return Boolean(first);
	};

	const send = (data: FormData) => {
		const order = String(data.get("order") ?? "").trim();
		const email = String(data.get("email") ?? "").trim();
		setFailed(null);
		if (point({ order: order ? undefined : errors.required, email: email ? undefined : errors.required }))
			return;
		start(async () => {
			const result = await requestAccess(channel, { order, email }).catch(() => null);
			if (result?.ok) return setSent(true);
			if (result?.code === "INVALID_REQUEST") {
				point(result.field === "email" ? { email: errors.email } : { order: errors.field });
				return;
			}
			setFailed(result ? failureText(result, errors) : errors.again);
		});
	};

	if (sent) {
		return (
			<div>
				<h1
					ref={sentRef}
					tabIndex={-1}
					className="text-text-primary text-2xl font-extrabold focus:outline-hidden"
				>
					{access.title}
				</h1>
				<div className={noteLook("good", "mt-4")}>
					<p className="font-semibold">{access.sent}</p>
					<p>{access.sentHint}</p>
				</div>
				<button type="button" onClick={() => setSent(false)} className={`${TEXT_BUTTON} mt-2`}>
					{access.again}
				</button>
			</div>
		);
	}

	return (
		<form
			ref={form}
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				if (!pending) send(new FormData(event.currentTarget));
			}}
			className="space-y-5"
		>
			<div>
				<h1 className="text-text-primary text-2xl font-extrabold tracking-[-0.03em] sm:text-3xl">
					{access.title}
				</h1>
				<p className="text-text-secondary mt-2 max-w-[65ch]">
					{taken === "all"
						? access.intro
						: `${taken === "none" ? access.off : access.offGuests} ${access.offOwn}`}
				</p>
			</div>
			<Field id={`${id}-order`} label={access.order} hint={access.orderHint} error={wrong.order}>
				{(props) => (
					<input
						{...props}
						name="order"
						inputMode="numeric"
						autoComplete="off"
						maxLength={24}
						className={FIELD}
					/>
				)}
			</Field>
			<Field id={`${id}-email`} label={access.email} error={wrong.email}>
				{(props) => (
					<input
						{...props}
						type="email"
						name="email"
						autoComplete="email"
						maxLength={254}
						className={FIELD}
					/>
				)}
			</Field>
			{failed && (
				<p role="alert" className={noteLook("bad")}>
					{failed}
				</p>
			)}
			<button type="submit" disabled={pending} className={buttonLook("main", "min-h-12 px-8")}>
				{pending ? access.sending : access.send}
			</button>
		</form>
	);
}
