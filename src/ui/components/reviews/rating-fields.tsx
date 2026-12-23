"use client";

import { useId } from "react";
import { type Aspects, type Dictionary } from "@/lib/reviews/contract/types.generated";
import { filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { lengthOf, LIMITS, type Byline, type RatingDraft } from "@/lib/reviews/draft";
import { looksLikeFullName, personalDetails } from "@/lib/reviews/personal";
import { Field } from "./field";
import { FIELD } from "./kit";
import { StarInput } from "./star-input";

/** The parts of the form a rating is made of. The form for a new rating and the one for a change share them. */

export type FormCopy = Pick<
	ReviewsCopy,
	"form" | "stars" | "errors" | "dictionary" | "aspect" | "locale" | "counts" | "list" | "parts" | "sent"
>;

type Change = (change: Partial<RatingDraft>) => void;

export function ReviewText({
	draft,
	onChange,
	label,
	hint,
	part,
	copy: { errors, form },
}: {
	draft: RatingDraft;
	onChange: Change;
	label: string;
	hint?: string;
	/** Which text this is, so the form can bring its author back to it. */
	part: string;
	copy: FormCopy;
}) {
	const id = useId();
	const warnings = personalDetails(draft.text);
	const length = lengthOf(draft.text);
	const error = length > LIMITS.text ? filled(errors.tooLong, { max: LIMITS.text }) : undefined;
	return (
		<div data-part={`${part}-text`}>
			<Field id={id} label={label} hint={hint} error={error}>
				{(props) => (
					<textarea
						{...props}
						rows={4}
						value={draft.text}
						onChange={(event) => onChange({ text: event.target.value })}
						className={FIELD}
					/>
				)}
			</Field>
			{length > LIMITS.text * 0.8 && (
				<p className="text-text-secondary mt-1 text-sm">
					{filled(form.characters, { count: length, max: LIMITS.text })}
				</p>
			)}
			<div aria-live="polite">
				{warnings.map((kind) => (
					<p key={kind} className="text-status-warning mt-1.5 text-sm font-medium">
						{form.personal[kind]}
					</p>
				))}
			</div>
		</div>
	);
}

/** At most three short questions about this kind of product. Every one may be left out. */
export function ShortQuestions({
	dictionary,
	draft,
	onChange,
	copy: { form, dictionary: words },
}: {
	dictionary: Dictionary;
	draft: RatingDraft;
	onChange: Change;
	copy: FormCopy;
}) {
	const name = useId();
	return (
		<div className="space-y-4">
			<p className="text-text-primary text-sm font-semibold">{form.answers}</p>
			{dictionary.questions.map((question) => {
				const known = words[dictionary.id]?.[question.id];
				const choose = (option: string | null) => {
					const { [question.id]: _, ...rest } = draft.answers;
					onChange({ answers: option ? { ...rest, [question.id]: option } : rest });
				};
				return (
					<fieldset key={question.id}>
						<legend className="text-text-secondary mb-1.5 text-sm">{known?.ask ?? question.label}</legend>
						<div className="flex flex-wrap gap-2">
							{[
								...question.options.map((option) => ({
									id: option.id as string | null,
									label: known?.options[option.id] ?? option.label,
								})),
								{ id: null, label: form.unknown },
							].map((option) => {
								const checked = (draft.answers[question.id] ?? null) === option.id;
								return (
									<label
										key={option.id ?? "unknown"}
										className="border-border-default has-checked:border-brand has-checked:text-brand has-checked:ring-brand has-focus-visible:ring-ring inline-flex min-h-11 cursor-pointer items-center rounded-xs border px-4 text-sm has-checked:font-semibold has-checked:ring-1 has-focus-visible:ring-2"
									>
										<input
											type="radio"
											name={`${name}-${question.id}`}
											checked={checked}
											onChange={() => choose(option.id)}
											className="sr-only"
										/>
										{option.label}
									</label>
								);
							})}
						</div>
					</fieldset>
				);
			})}
		</div>
	);
}

export function ShopAspects({
	name,
	draft,
	onChange,
	copy,
}: {
	name: string;
	draft: RatingDraft;
	onChange: Change;
	copy: FormCopy;
}) {
	return (
		<div className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
			{(Object.keys(copy.aspect) as (keyof Aspects)[]).map((aspect) => (
				<StarInput
					key={aspect}
					name={`${name}-${aspect}`}
					legend={copy.aspect[aspect]}
					value={draft.aspects[aspect] ?? null}
					onChange={(stars) => onChange({ aspects: { ...draft.aspects, [aspect]: stars } })}
					copy={copy}
					size="small"
				/>
			))}
		</div>
	);
}

/** Who signs and which car it is about. Both are public, both are optional, neither comes from the invoice. */
export function BylineFields({
	byline,
	onChange,
	withVehicle,
	errors: wrong = {},
	copy: { form },
}: {
	byline: Byline;
	onChange: (change: Partial<Byline>) => void;
	withVehicle: boolean;
	errors?: { signature?: string; vehicle?: string };
	copy: FormCopy;
}) {
	const id = useId();
	const warning = (value: string) =>
		personalDetails(value)
			.map((kind) => form.personal[kind])
			.join(" ") || null;
	return (
		<div className="grid gap-5 sm:grid-cols-2">
			<div>
				<Field
					id={`${id}-signature`}
					label={form.signature}
					hint={form.signatureHint}
					error={wrong.signature}
				>
					{(props) => (
						<input
							{...props}
							autoComplete="off"
							maxLength={LIMITS.signature}
							value={byline.signature}
							onChange={(event) => onChange({ signature: event.target.value })}
							className={FIELD}
						/>
					)}
				</Field>
				<p aria-live="polite" className="text-status-warning mt-1.5 text-sm font-medium empty:hidden">
					{looksLikeFullName(byline.signature) ? form.personal.fullName : warning(byline.signature)}
				</p>
			</div>
			{withVehicle && (
				<div>
					<Field id={`${id}-vehicle`} label={form.vehicle} hint={form.vehicleHint} error={wrong.vehicle}>
						{(props) => (
							<input
								{...props}
								autoComplete="off"
								maxLength={LIMITS.vehicle}
								value={byline.vehicle}
								onChange={(event) => onChange({ vehicle: event.target.value })}
								className={FIELD}
							/>
						)}
					</Field>
					<p aria-live="polite" className="text-status-warning mt-1.5 text-sm font-medium empty:hidden">
						{warning(byline.vehicle)}
					</p>
				</div>
			)}
		</div>
	);
}
