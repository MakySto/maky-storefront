"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { askQuestion, type AskedProduct } from "@/lib/reviews/actions/questions";
import { type PublicQuestion } from "@/lib/reviews/contract/types.generated";
import { filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { failureText } from "@/lib/reviews/failure-text";
import { personalDetails } from "@/lib/reviews/personal";
import { closest, isAboutFit, isAboutOrder } from "@/lib/reviews/similar";
import { type ProductFact } from "./facts";
import { buttonLook, FIELD, LINK, noteLook, TEXT_BUTTON } from "./kit";
import { useAttempt } from "./use-attempt";

export type AskCopy = Pick<ReviewsCopy, "ask" | "errors" | "counts" | "locale">;

export interface AskContext {
	channel: string;
	product: AskedProduct & { readonly name: string };
	/** The public parameters of the product. */
	facts: readonly ProductFact[];
	/** The car this set is made for, and the car the shopper has chosen in the shop. */
	cars: { readonly madeFor: string | null; readonly mine: string | null };
	/** Where the shopper finds offers for another car. */
	vehicleHref: string;
	/** Something about an order is answered privately, by somebody who can see it. */
	contactHref: string;
}

const LIMIT = 2_000;
/** An unfinished question survives a look at another variant or product in the same tab. */
const DRAFT = "maky-question-draft";

interface Draft {
	readonly question: string;
	readonly vehicle: string | null;
	readonly variantId: string;
}

function readDraft(): Draft | null {
	try {
		const draft = JSON.parse(sessionStorage.getItem(DRAFT) ?? "null") as Draft | null;
		return typeof draft?.question === "string" && draft.question.trim() ? draft : null;
	} catch {
		return null;
	}
}

function writeDraft(draft: Draft | null): void {
	try {
		if (draft) sessionStorage.setItem(DRAFT, JSON.stringify(draft));
		else sessionStorage.removeItem(DRAFT);
	} catch {
		// A browser that keeps nothing. The form works without it.
	}
}

/**
 * A question about exactly this product: the text and an e-mail for the answer, nothing else is needed. While
 * it is being written, the answers and parameters the shop already has are offered from the page itself. What
 * is typed does not leave the browser before it is sent.
 */
export function AskForm({
	channel,
	product,
	facts,
	cars,
	vehicleHref,
	contactHref,
	copy: { ask, errors },
	questions,
	onOpenAnswer,
	onClose,
}: AskContext & {
	copy: AskCopy;
	questions: readonly PublicQuestion[];
	onOpenAnswer: (question: PublicQuestion) => void;
	onClose: () => void;
}) {
	const id = useId();
	const form = useRef<HTMLFormElement>(null);
	const doneRef = useRef<HTMLHeadingElement>(null);
	const attemptOf = useAttempt();
	const [started] = useState(readDraft);
	const [question, setQuestion] = useState(started?.question ?? "");
	const [vehicle, setVehicle] = useState(started?.vehicle ?? cars.mine ?? "");
	const [email, setEmail] = useState("");
	const [mayPublish, setMayPublish] = useState(false);
	const [wrong, setWrong] = useState<Partial<Record<"question" | "email", string>>>({});
	const [failed, setFailed] = useState<string | null>(null);
	const [sent, setSent] = useState<{ published: boolean; confirmed: boolean } | null>(null);
	const [pending, start] = useTransition();
	const showVehicle = Boolean(cars.madeFor || cars.mine || started?.vehicle);

	useEffect(() => {
		form.current?.querySelector("textarea")?.focus();
	}, []);
	useEffect(() => {
		if (sent) doneRef.current?.focus();
	}, [sent]);

	const typed = question.trim();
	const hints = useMemo(() => {
		if (typed.length < 5) return null;
		const answers = closest(
			typed,
			questions,
			(each) => [each.question, ...each.answers.map(({ text }) => text)].join(" "),
			2,
		);
		return {
			answers,
			facts: closest(typed, facts, ({ label }) => label, 2),
			fit: cars.madeFor !== null && isAboutFit(typed),
			order: isAboutOrder(typed),
		};
	}, [typed, questions, facts, cars.madeFor]);
	const personal = personalDetails(typed).some((kind) => kind !== "link");

	const write = (next: string) => {
		setQuestion(next);
		setWrong((current) => ({ ...current, question: undefined }));
		writeDraft(next.trim() ? { question: next, vehicle, variantId: product.variantId } : null);
	};

	const send = () => {
		const missing = {
			question: !typed
				? errors.required
				: typed.length > LIMIT
					? filled(errors.tooLong, { max: LIMIT })
					: undefined,
			email: !email.trim()
				? errors.required
				: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())
					? undefined
					: errors.email,
		};
		setWrong(missing);
		setFailed(null);
		const first = missing.question ? "question" : missing.email ? "email" : null;
		if (first) {
			form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
			return;
		}
		start(async () => {
			const content = {
				product: { slug: product.slug, variantId: product.variantId },
				question: typed,
				email: email.trim(),
				vehicle: showVehicle ? vehicle.trim() || null : null,
				mayPublish,
			};
			const result = await askQuestion(channel, { ...content, attempt: attemptOf(content) }).catch(
				() => null,
			);
			if (result?.ok) {
				writeDraft(null);
				setSent({ published: mayPublish, confirmed: result.value.emailConfirmed });
				return;
			}
			if (result?.code === "INVALID_REQUEST" && (result.field === "question" || result.field === "email")) {
				setWrong({ [result.field]: result.field === "email" ? errors.email : errors.field });
				form.current?.querySelector<HTMLElement>(`[name="${result.field}"]`)?.focus();
				return;
			}
			setFailed(result ? failureText(result, errors) : errors.again);
		});
	};

	if (sent) {
		return (
			<div className={noteLook("good", "space-y-1")}>
				<h3 ref={doneRef} tabIndex={-1} className="text-base font-semibold focus:outline-hidden">
					{ask.doneTitle}
				</h3>
				<p>{ask.done}</p>
				<p>{!sent.published ? ask.donePrivate : sent.confirmed ? null : ask.donePublish}</p>
				<button
					type="button"
					onClick={() => {
						setQuestion("");
						setMayPublish(false);
						setSent(null);
					}}
					className={TEXT_BUTTON}
				>
					{ask.another}
				</button>
			</div>
		);
	}

	return (
		<form ref={form} action={send} noValidate aria-labelledby={`${id}-title`} className="max-w-2xl space-y-5">
			<div>
				<h3 id={`${id}-title`} className="text-text-primary text-lg font-bold">
					{ask.title}
				</h3>
				<p className="text-text-secondary mt-1 text-sm">
					{ask.about}: <span className="text-text-primary font-medium break-words">{product.name}</span>
				</p>
				{started && started.variantId !== product.variantId && (
					<p role="status" className={noteLook("info", "mt-3")}>
						{filled(ask.moved, { product: product.name })}
					</p>
				)}
			</div>

			<Field label={ask.question} error={wrong.question} id={`${id}-question`}>
				{(props) => (
					<textarea
						{...props}
						name="question"
						rows={4}
						value={question}
						onChange={(event) => write(event.target.value)}
						placeholder={ask.placeholder}
						className={FIELD}
					/>
				)}
			</Field>

			{/* Announced politely: it appears while somebody is typing and must not take the keyboard. */}
			<div aria-live="polite" className="space-y-3 empty:hidden">
				{hints && (hints.answers.length > 0 || hints.facts.length > 0) && (
					<div className={noteLook("plain", "space-y-3")}>
						<p className="text-text-primary font-semibold">{ask.found}</p>
						{hints.facts.length > 0 && (
							<dl>
								{hints.facts.map(({ label, value }) => (
									<div key={label} className="flex flex-wrap gap-x-2">
										<dt>{label}:</dt>
										<dd className="text-text-primary font-semibold">{value}</dd>
									</div>
								))}
								<div className="text-xs">
									<dt className="sr-only">{ask.found}</dt>
									<dd>{ask.fact}</dd>
								</div>
							</dl>
						)}
						{hints.answers.map((each) => (
							<div key={each.id}>
								<p className="text-text-primary font-medium break-words">{each.question}</p>
								<p className="line-clamp-3 break-words">{each.answers[0]?.text}</p>
								<button type="button" onClick={() => onOpenAnswer(each)} className={TEXT_BUTTON}>
									{ask.openAnswer}
								</button>
							</div>
						))}
					</div>
				)}
				{hints?.fit && cars.madeFor && (
					<div className={noteLook("info")}>
						<p>
							{filled(ask.vehicleFound, { vehicle: cars.madeFor })} {ask.vehicleFoundOther}
						</p>
						<Link href={vehicleHref} className={`${LINK} inline-flex min-h-11 items-center font-semibold`}>
							{ask.chooseVehicle}
						</Link>
					</div>
				)}
				{hints?.order && (
					<div className={noteLook("info")}>
						<p>
							{ask.order} {ask.orderHint}
						</p>
						<Link href={contactHref} className={`${LINK} inline-flex min-h-11 items-center font-semibold`}>
							{ask.contact}
						</Link>
					</div>
				)}
				{personal && <p className={noteLook("warn")}>{ask.personal}</p>}
			</div>

			<Field label={ask.email} hint={ask.emailHint} error={wrong.email} id={`${id}-email`}>
				{(props) => (
					<input
						{...props}
						type="email"
						name="email"
						autoComplete="email"
						inputMode="email"
						maxLength={254}
						value={email}
						onChange={(event) => {
							setEmail(event.target.value);
							setWrong((current) => ({ ...current, email: undefined }));
						}}
						className={FIELD}
					/>
				)}
			</Field>

			{showVehicle && (
				<Field label={ask.vehicle} hint={ask.vehicleHint} id={`${id}-vehicle`}>
					{(props) => (
						<input
							{...props}
							name="vehicle"
							maxLength={80}
							value={vehicle}
							onChange={(event) => setVehicle(event.target.value)}
							className={FIELD}
						/>
					)}
				</Field>
			)}

			<div>
				<label className="flex cursor-pointer items-start gap-3 py-1.5 text-sm">
					<input
						type="checkbox"
						name="mayPublish"
						checked={mayPublish}
						onChange={(event) => setMayPublish(event.target.checked)}
						className="accent-primary mt-0.5 size-5 shrink-0"
					/>
					<span>
						<span className="text-text-primary block">{ask.publish}</span>
						<span className="text-text-secondary block">{ask.publishHint}</span>
					</span>
				</label>
				{mayPublish && typed && (
					<figure className="border-border-subtle mt-3 rounded-xs border p-4">
						<figcaption className="text-text-secondary text-xs">{ask.preview}</figcaption>
						<p className="text-text-primary mt-1 font-semibold break-words whitespace-pre-line">{typed}</p>
					</figure>
				)}
			</div>

			{failed && (
				<p role="alert" className={noteLook("bad")}>
					{failed}
				</p>
			)}
			<div className="flex flex-wrap gap-3">
				<button type="submit" disabled={pending} className={buttonLook("main")}>
					{pending ? ask.sending : ask.send}
				</button>
				<button type="button" onClick={onClose} className={buttonLook("plain")}>
					{ask.close}
				</button>
			</div>
		</form>
	);
}

/** A labelled field whose hint and error belong to it for a screen reader too. */
export function Field({
	label,
	hint,
	error,
	id,
	children,
}: {
	label: string;
	hint?: string;
	error?: string;
	id: string;
	children: (props: {
		id: string;
		"aria-describedby": string | undefined;
		"aria-invalid": true | undefined;
	}) => ReactNode;
}) {
	const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
	return (
		<div>
			<label htmlFor={id} className="text-text-primary mb-1.5 block text-sm font-semibold">
				{label}
			</label>
			{children({
				id,
				"aria-describedby": described || undefined,
				"aria-invalid": error ? true : undefined,
			})}
			{error && (
				<p id={`${id}-error`} className="text-status-danger mt-1.5 text-sm font-medium">
					{error}
				</p>
			)}
			{hint && (
				<p id={`${id}-hint`} className="text-text-secondary mt-1.5 text-sm">
					{hint}
				</p>
			)}
		</div>
	);
}
