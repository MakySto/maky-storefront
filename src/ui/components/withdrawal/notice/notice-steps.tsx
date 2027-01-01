"use client";

import { type RefObject } from "react";
import { type WithdrawalScope } from "@/lib/withdrawal/contract";
import {
	type ContactField,
	type ContactProblems,
	type NoticeContact,
	type NoticeReview,
} from "@/lib/withdrawal/notice/notice";
import { buttonSecondary, Field, inputBase, invalidRing } from "../withdrawal-field";
import { noticeDate, primaryButton, textLink } from "./notice-parts";

const heading = "text-text-primary text-xl font-semibold outline-none";

export type StepHeading = RefObject<HTMLHeadingElement | null>;

const CONTACT_FIELDS: readonly {
	readonly name: Exclude<ContactField, "orderNumber" | "note">;
	readonly label: string;
	readonly hint?: string;
	readonly type: string;
	readonly autoComplete: string;
	readonly required: boolean;
}[] = [
	{ name: "name", label: "Meno a priezvisko", type: "text", autoComplete: "name", required: true },
	{
		name: "email",
		label: "E-mail na potvrdenie",
		hint: "Na túto adresu vám hneď pošleme potvrdenie s celým znením oznámenia.",
		type: "email",
		autoComplete: "email",
		required: true,
	},
	{
		name: "phone",
		label: "Telefón",
		hint: "Použijeme ho iba vtedy, ak budeme potrebovať niečo upresniť.",
		type: "tel",
		autoComplete: "tel",
		required: false,
	},
];

export function ContactFields({
	contact,
	problems,
	onChange,
	id,
	children,
}: {
	contact: NoticeContact;
	problems: ContactProblems;
	onChange: (contact: NoticeContact) => void;
	id: (name: string) => string;
	/** How the purchase is identified: the part that differs between an account and a guest. */
	children: React.ReactNode;
}) {
	return (
		<>
			<fieldset className="space-y-4">
				<legend className="text-text-primary mb-1 text-base font-semibold">Vaše údaje</legend>
				{CONTACT_FIELDS.map((field) => (
					<Field
						key={field.name}
						id={id(field.name)}
						label={field.label}
						hint={field.hint}
						required={field.required}
						error={problems[field.name]}
					>
						{(describedBy, invalid) => (
							<input
								id={id(field.name)}
								// Not `type="email"`: the browser would refuse the step with its own message, in its own
								// language, and would strip what was typed.
								type={field.type === "email" ? "text" : field.type}
								inputMode={field.type === "email" ? "email" : undefined}
								autoCapitalize={field.type === "email" ? "none" : undefined}
								spellCheck={field.type === "text" ? undefined : false}
								autoComplete={field.autoComplete}
								value={contact[field.name]}
								onChange={(event) => onChange({ ...contact, [field.name]: event.target.value })}
								aria-required={field.required || undefined}
								aria-invalid={invalid || undefined}
								aria-describedby={describedBy}
								className={`${inputBase} ${invalid ? invalidRing : ""}`}
							/>
						)}
					</Field>
				))}
			</fieldset>

			{children}

			<Field id={id("note")} label="Poznámka" hint="Dôvod uvádzať nemusíte." error={problems.note}>
				{(describedBy, invalid) => (
					<textarea
						id={id("note")}
						rows={3}
						value={contact.note}
						onChange={(event) => onChange({ ...contact, note: event.target.value })}
						aria-invalid={invalid || undefined}
						aria-describedby={describedBy}
						className={`${inputBase} ${invalid ? invalidRing : ""}`}
					/>
				)}
			</Field>
		</>
	);
}

const SCOPES: readonly { readonly value: WithdrawalScope; readonly label: string; readonly hint: string }[] =
	[
		{ value: "wholeOrder", label: "Celú objednávku", hint: "Odstúpite od všetkého, čo v nej je." },
		{ value: "selectedItems", label: "Vybrané položky", hint: "Určíte, čo a koľko kusov." },
	];

/** Two equal ways, neither of them marked in advance. */
export function ScopeChoice({
	scope,
	problem,
	onChange,
	id,
}: {
	scope: WithdrawalScope | "";
	problem?: string;
	onChange: (scope: WithdrawalScope) => void;
	id: (name: string) => string;
}) {
	return (
		<fieldset aria-describedby={problem ? id("scope-error") : undefined}>
			<legend className="text-text-primary text-base font-semibold">Čo chcete vrátiť?</legend>
			<div className="mt-3 grid gap-3 sm:grid-cols-2">
				{SCOPES.map((option) => (
					<label
						key={option.value}
						className={`bg-surface-card flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-4 ${
							scope === option.value ? "border-brand" : problem ? invalidRing : "border-border-default"
						}`}
					>
						<input
							type="radio"
							name={id("scope")}
							value={option.value}
							checked={scope === option.value}
							onChange={() => onChange(option.value)}
							data-invalid={problem ? "" : undefined}
							className="text-brand focus:ring-focus-ring mt-0.5 h-5 w-5 shrink-0"
						/>
						<span>
							<span className="text-text-primary block text-sm font-semibold">{option.label}</span>
							<span className="text-text-secondary block text-sm">{option.hint}</span>
						</span>
					</label>
				))}
			</div>
			{problem ? (
				<p id={id("scope-error")} className="text-status-danger mt-2 text-xs font-medium">
					{problem}
				</p>
			) : null}
		</fieldset>
	);
}

function ReviewRow({ label, children }: { label: string; children: React.ReactNode }) {
	return (
		<div className="border-border-subtle gap-4 border-b py-3 last:border-0 sm:flex">
			<dt className="text-text-secondary shrink-0 text-sm sm:w-40">{label}</dt>
			<dd className="text-text-primary min-w-0 text-sm font-medium break-words">{children}</dd>
		</div>
	);
}

/**
 * The whole content of the notice, as the server composed it.
 *
 * Nothing on this step is an editable field and the confirmation is not the submit button of any
 * form, so no key pressed in a field can send the notice.
 */
export function ReviewStep({
	review,
	orderedOn,
	confirming,
	privacyHref,
	headingRef,
	onConfirm,
	onEditContact,
	onBack,
}: {
	review: NoticeReview;
	orderedOn: string | null;
	confirming: boolean;
	privacyHref: string;
	headingRef: StepHeading;
	onConfirm: () => void;
	onEditContact: () => void;
	onBack: () => void;
}) {
	const items: readonly { name: string; quantity: number; sku?: string | null }[] =
		review.scope === "selectedItems"
			? review.items.map((item) => ({ ...item, name: item.productName }))
			: review.overview;
	return (
		<div className="space-y-6">
			<div>
				<h3 ref={headingRef} tabIndex={-1} className={heading}>
					Skontrolujte oznámenie
				</h3>
				<p className="text-text-secondary mt-1 text-sm">
					Toto je celý obsah oznámenia. Odošleme ho až po stlačení tlačidla nižšie.
				</p>
			</div>

			<dl className="border-border-default bg-surface-card rounded-md border px-4" data-testid="review">
				<ReviewRow label={review.verified ? "Objednávka" : "Označenie nákupu"}>
					{review.orderNumber}
					{review.verified && orderedOn ? (
						<span className="text-text-secondary font-normal"> z {noticeDate(orderedOn)}</span>
					) : null}
				</ReviewRow>
				<ReviewRow label="Rozsah">
					{review.scope === "wholeOrder" ? "Celá objednávka" : "Iba tieto položky"}
				</ReviewRow>
				{items.length > 0 ? (
					<ReviewRow label={review.scope === "wholeOrder" ? "Položky objednávky" : "Vraciate"}>
						<ul className="space-y-1" data-testid="review-items">
							{items.map((item, index) => (
								<li key={index}>
									{item.quantity} × {item.name}
									{item.sku ? (
										<span className="text-text-secondary font-normal"> (kód {item.sku})</span>
									) : null}
								</li>
							))}
						</ul>
					</ReviewRow>
				) : null}
				{review.overviewOmitted ? (
					<ReviewRow label="Položky objednávky">
						<span className="font-normal">
							Objednávka má viac položiek, než sa do oznámenia zmestí. Odstupujete od všetkých, preto ich
							jednotlivo nevypisujeme.
						</span>
					</ReviewRow>
				) : null}
				<ReviewRow label="Meno a priezvisko">{review.customer.name}</ReviewRow>
				<ReviewRow label="E-mail">{review.customer.email}</ReviewRow>
				{review.customer.phone ? <ReviewRow label="Telefón">{review.customer.phone}</ReviewRow> : null}
				{review.note ? (
					<ReviewRow label="Poznámka">
						<span className="font-normal whitespace-pre-line">{review.note}</span>
					</ReviewRow>
				) : null}
			</dl>

			<section aria-labelledby="notice-statement">
				<h4 id="notice-statement" className="text-text-primary text-base font-semibold">
					Znenie vášho oznámenia
				</h4>
				<p
					className="border-brand bg-surface-card text-text-primary mt-2 border-l-4 px-4 py-3 text-base break-words"
					data-testid="statement"
				>
					{review.statement}
				</p>
			</section>

			<p className="text-text-secondary text-sm">
				Potvrdenie s dátumom a časom odoslania pošleme na {review.customer.email}. Keby po potvrdení vypadlo
				spojenie, dokončíme toto isté oznámenie sami, aj keď stránku zavriete. Ako pracujeme s vašimi údajmi,
				nájdete v{" "}
				<a className={textLink} href={privacyHref} target="_blank" rel="noopener">
					ochrane osobných údajov
				</a>
				.
			</p>

			<div className="space-y-3">
				<button type="button" onClick={onConfirm} disabled={confirming} className={primaryButton}>
					{confirming ? "Odosielame oznámenie…" : "Potvrdiť odstúpenie od zmluvy"}
				</button>
				<div className="flex flex-wrap gap-3">
					<button type="button" onClick={onBack} disabled={confirming} className={buttonSecondary}>
						Späť
					</button>
					<button type="button" onClick={onEditContact} disabled={confirming} className={buttonSecondary}>
						Upraviť údaje
					</button>
				</div>
			</div>
		</div>
	);
}
