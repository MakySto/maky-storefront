"use client";

import { useId, useRef, useState, useTransition } from "react";
import { acceptWording, updateRating, withdrawRating } from "@/lib/reviews/actions/ratings";
import { type Door } from "@/lib/reviews/actor";
import { type Dictionary, type OwnReview, type PartState } from "@/lib/reviews/contract/types.generated";
import { counted, filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { contentOf, draftOf, lengthOf, LIMITS, type RatingDraft } from "@/lib/reviews/draft";
import { failureText } from "@/lib/reviews/failure-text";
import { type Failure } from "@/lib/reviews/result";
import { cn } from "@/lib/utils";
import { Stars } from "@/ui/components/product/star-rating";
import { buttonLook, noteLook, TEXT_BUTTON } from "./kit";
import { PhotoPicker } from "./photo-picker";
import { BylineFields, ReviewText, ShopAspects, ShortQuestions, type FormCopy } from "./rating-fields";
import { StarInput } from "./star-input";
import { useAttempt } from "./use-attempt";

export type OwnCopy = FormCopy & Pick<ReviewsCopy, "account">;

/** The one word that says where a rating stands. Never "published" unless the text really is on the web. */
export function standing(review: OwnReview): keyof ReviewsCopy["account"]["states"] {
	if (review.rating === "withdrawn") return "withdrawn";
	const parts: PartState[] = [review.states.text, review.states.signature, review.states.vehicle];
	const photos = review.photos.map(({ state }) => state);
	if (parts.includes("returned") || photos.includes("returned")) return "returned";
	if (review.rating === "held") return "held";
	if (parts.includes("waiting") || photos.includes("waiting")) return "waiting";
	if (review.states.text === "rejected") return "rejected";
	return review.states.text === "approved" ? "published" : "counted";
}

const STATE_LOOK = {
	waiting: "bg-status-warning-bg text-status-warning",
	returned: "bg-status-info-bg text-status-info",
	published: "bg-status-success-bg text-status-success",
	counted: "bg-status-success-bg text-status-success",
	held: "bg-status-warning-bg text-status-warning",
	withdrawn: "bg-surface-muted text-text-secondary",
	rejected: "bg-status-danger-bg text-status-danger",
} as const;

/** A rating its author already gave: where it stands, what we asked to change, and the ways to change it. */
export function OwnRating({
	channel,
	door,
	review,
	title,
	dictionary,
	photosOn,
	editable,
	uploadHref,
	copy,
	onChanged,
	onSession,
}: {
	channel: string;
	door: Door;
	review: OwnReview;
	title: string;
	dictionary: Dictionary | null;
	photosOn: boolean;
	/** Whether new words are taken now. Taking the rating back is always possible. */
	editable: boolean;
	uploadHref: string;
	copy: OwnCopy;
	/** Something was stored. The caller reads the present state again. */
	onChanged: (withdrawn: boolean) => void;
	onSession: (failure: Failure) => void;
}) {
	const { account, form, errors } = copy;
	const [mode, setMode] = useState<"view" | "edit" | "withdraw">("view");
	const [note, setNote] = useState<{ good: boolean; text: string } | null>(null);
	const [pending, start] = useTransition();
	const state = standing(review);
	const reasons = Object.entries(review.decisions);

	const run = (command: () => Promise<{ ok: true } | Failure>, saved: string, withdrawn = false) =>
		start(async () => {
			setNote(null);
			const result = await command().catch(() => null);
			if (result?.ok) {
				setMode("view");
				setNote({ good: true, text: saved });
				return onChanged(withdrawn);
			}
			if (result && (result.code === "SESSION_ENDED" || result.code === "SIGNED_OUT"))
				return onSession(result);
			if (result?.code === "VERSION_CONFLICT") onChanged(false);
			setNote({ good: false, text: result ? failureText(result, errors) : errors.again });
		});

	return (
		<article className="border-border-subtle rounded-sm border p-4 sm:p-5">
			<header className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
				<h3 className="text-text-primary min-w-0 font-semibold break-words">{title}</h3>
				<span className={cn("rounded-xs px-2 py-0.5 text-xs font-semibold", STATE_LOOK[state])}>
					{account.states[state]}
				</span>
			</header>

			{mode === "edit" ? (
				<EditRating
					{...{ channel, door, review, dictionary, photosOn, uploadHref, copy, pending }}
					error={note && !note.good ? note.text : null}
					onCancel={() => setMode("view")}
					onSave={(attempt, content) =>
						run(
							() =>
								updateRating(channel, door, {
									attempt,
									id: review.id,
									expectedVersion: review.version,
									content,
								}),
							form.saved,
						)
					}
				/>
			) : (
				<>
					<p className="mt-2 flex items-center gap-2 text-sm">
						<Stars value={review.stars} className="text-base" />
						{filled(copy.stars.outOf, { value: review.stars })}
					</p>
					{review.text && (
						<p className="text-text-primary mt-2 max-w-[72ch] break-words whitespace-pre-line">
							{review.text}
						</p>
					)}
					{review.photos.length > 0 && (
						<p className="text-text-secondary mt-1 text-sm">
							{counted(form.previewPhotos, review.photos.length, copy.locale)}
						</p>
					)}
					{reasons.length > 0 && review.rating !== "withdrawn" && (
						<ul className={noteLook("info", "mt-3 space-y-1")}>
							{reasons.map(([part, { reason, note: words }]) => (
								<li key={part}>
									<span className="font-semibold">
										{account.partOf[part.split(":")[0] as keyof typeof account.partOf] ?? account.partOf.text}
										:
									</span>{" "}
									{account.reason[reason]} {words}
								</li>
							))}
						</ul>
					)}
					{editable && review.proposal && (
						<div className="border-border-default mt-3 rounded-xs border p-4">
							<p className="text-text-secondary text-sm">{account.proposal}</p>
							<p className="text-text-primary mt-1 break-words whitespace-pre-line">{review.proposal}</p>
							<button
								type="button"
								disabled={pending}
								onClick={() =>
									run(
										() => acceptWording(channel, door, { id: review.id, expectedVersion: review.version }),
										form.saved,
									)
								}
								className={buttonLook("main", "mt-3")}
							>
								{account.accept}
							</button>
						</div>
					)}
					{review.reply && (
						<div className="border-brand mt-3 border-l-2 pl-4 text-sm">
							<p className="text-brand font-semibold">{copy.list.reply}</p>
							<p className="mt-0.5 break-words whitespace-pre-line">{review.reply.text}</p>
						</div>
					)}
					{review.rating !== "withdrawn" &&
						(mode === "withdraw" ? (
							<div
								role="alertdialog"
								aria-label={form.withdraw}
								className={noteLook("warn", "mt-3 space-y-3")}
							>
								<p>{form.withdrawConfirm}</p>
								<div className="flex flex-wrap gap-3">
									<button
										type="button"
										disabled={pending}
										onClick={() => run(() => withdrawRating(channel, door, review.id), form.withdrawn, true)}
										className={buttonLook("plain")}
									>
										{form.withdrawYes}
									</button>
									<button
										type="button"
										autoFocus
										onClick={() => setMode("view")}
										className={buttonLook("plain")}
									>
										{form.withdrawNo}
									</button>
								</div>
							</div>
						) : (
							<div className="mt-2 flex flex-wrap gap-x-5">
								{editable && (
									<button type="button" onClick={() => setMode("edit")} className={TEXT_BUTTON}>
										{form.edit}
										<span className="sr-only">: {title}</span>
									</button>
								)}
								<button
									type="button"
									onClick={() => setMode("withdraw")}
									className={cn(TEXT_BUTTON, "text-text-secondary")}
								>
									{form.withdraw}
									<span className="sr-only">: {title}</span>
								</button>
							</div>
						))}
				</>
			)}
			{note && mode !== "edit" && (
				<p role={note.good ? "status" : "alert"} className={noteLook(note.good ? "good" : "bad", "mt-3")}>
					{note.text}
				</p>
			)}
		</article>
	);
}

function EditRating({
	channel,
	door,
	review,
	dictionary,
	photosOn,
	uploadHref,
	copy,
	pending,
	error,
	onSave,
	onCancel,
}: {
	channel: string;
	door: Door;
	review: OwnReview;
	dictionary: Dictionary | null;
	photosOn: boolean;
	uploadHref: string;
	copy: OwnCopy;
	pending: boolean;
	error: string | null;
	onSave: (attempt: string, content: NonNullable<ReturnType<typeof contentOf>>) => void;
	onCancel: () => void;
}) {
	const id = useId();
	const { form, errors } = copy;
	const attemptOf = useAttempt();
	const root = useRef<HTMLFormElement>(null);
	const [draft, setDraft] = useState<RatingDraft>(() => draftOf(review));
	const [byline, setByline] = useState({ signature: review.signature ?? "", vehicle: review.vehicle ?? "" });
	const [missing, setMissing] = useState(false);
	const change = (next: Partial<RatingDraft>) => setDraft((current) => ({ ...current, ...next }));
	const { kind } = review;
	const whole = dictionary?.id.startsWith("roof-rack/") ? "set" : "product";
	const legend = kind === "part" ? form.part : kind === "shop" ? form.shop : form.overall[whole];

	return (
		<form
			ref={root}
			noValidate
			className="mt-4 space-y-6"
			onSubmit={(event) => {
				event.preventDefault();
				const content = contentOf(draft, byline, kind !== "shop");
				setMissing(!content);
				if (!content) return root.current?.querySelector("input")?.focus();
				if (lengthOf(draft.text) > LIMITS.text)
					return root.current?.querySelector<HTMLElement>('[data-part="own-text"] textarea')?.focus();
				onSave(attemptOf({ content, version: review.version }), content);
			}}
		>
			<StarInput
				name={`${id}-stars`}
				legend={legend}
				value={draft.stars}
				onChange={(stars) => change({ stars })}
				copy={copy}
				error={missing && !draft.stars ? errors.required : undefined}
			/>
			{kind === "shop" && <ShopAspects name={id} draft={draft} onChange={change} copy={copy} />}
			{kind === "product" && dictionary && (
				<ShortQuestions dictionary={dictionary} draft={draft} onChange={change} copy={copy} />
			)}
			<ReviewText
				part="own"
				draft={draft}
				onChange={change}
				label={kind === "part" ? form.partText : kind === "shop" ? form.shopText : form.text}
				copy={copy}
			/>
			{photosOn && kind === "product" && (
				<PhotoPicker
					channel={channel}
					door={door}
					uploadHref={uploadHref}
					target={{ id: review.id }}
					photos={draft.photos}
					onChange={(next) => setDraft((current) => ({ ...current, photos: next(current.photos) }))}
					copy={copy}
				/>
			)}
			<BylineFields
				byline={byline}
				onChange={(next) => setByline((current) => ({ ...current, ...next }))}
				withVehicle={kind !== "shop"}
				copy={copy}
			/>
			<p className="text-text-secondary text-sm">{form.check}</p>
			{error && (
				<p role="alert" className={noteLook("bad")}>
					{error}
				</p>
			)}
			<div className="flex flex-wrap gap-3">
				<button type="submit" disabled={pending} className={buttonLook("main")}>
					{pending ? form.sending : form.save}
				</button>
				<button type="button" onClick={onCancel} className={buttonLook("plain")}>
					{copy.list.close}
				</button>
			</div>
		</form>
	);
}
