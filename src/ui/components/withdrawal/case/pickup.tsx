"use client";

import { useId, useRef, useState } from "react";
import {
	CASE_LIMITS,
	readPickupDraft,
	type CaseAction,
	type PickupDraft,
	type WithdrawalCase,
} from "@/lib/withdrawal/case/case";
import { noticeDate, noticeMoment, primaryButton, textLink } from "../notice/notice-parts";
import { buttonSecondary, Field, inputBase, invalidRing } from "../withdrawal-field";
import { caseMoney } from "./case-text";
import { type CaseContact } from "./own-carrier";

const EMPTY: PickupDraft = { street: "", city: "", zip: "", phone: "", note: "" };

/** A question about the price. It orders nothing, and the text next to the button says so. */
export function PickupRequest({ busy, onSend }: { busy: boolean; onSend: (action: CaseAction) => void }) {
	const baseId = useId();
	const root = useRef<HTMLDivElement>(null);
	const [draft, setDraft] = useState(EMPTY);
	const [shown, setShown] = useState(false);
	const read = readPickupDraft(draft);
	const problems = shown && !read.ok ? read.problems : {};

	const input = (
		name: keyof PickupDraft,
		label: string,
		props: { autoComplete?: string; inputMode?: "numeric" | "tel"; hint?: string; required?: boolean },
	) => {
		const { hint, required, ...rest } = props;
		return (
			<Field id={`${baseId}-${name}`} label={label} hint={hint} error={problems[name]} required={required}>
				{(describedBy, invalid) => (
					<input
						{...rest}
						id={`${baseId}-${name}`}
						name={name}
						value={draft[name]}
						maxLength={name === "zip" ? 10 : CASE_LIMITS[name]}
						aria-required={required}
						aria-invalid={invalid || undefined}
						aria-describedby={describedBy}
						className={`${inputBase} ${invalid ? invalidRing : ""}`}
						onChange={(event) => setDraft({ ...draft, [name]: event.target.value })}
					/>
				)}
			</Field>
		);
	};

	const send = () => {
		if (read.ok) {
			onSend(read.action);
			return;
		}
		setShown(true);
		// The first field with a mistake, once React has marked it.
		requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
	};

	return (
		<div ref={root} className="space-y-4" data-testid="pickup-request">
			<p className="text-text-primary text-sm">
				Napíšte, odkiaľ máme tovar vyzdvihnúť. Cenu a termín vám pošleme e-mailom. Otázka nič neobjednáva a
				lehota na odoslanie tovaru sa ňou nepredlžuje.
			</p>
			<div className="grid gap-4 sm:grid-cols-2">
				<div className="sm:col-span-2">
					{input("street", "Ulica a číslo", { autoComplete: "street-address", required: true })}
				</div>
				{input("city", "Mesto alebo obec", { autoComplete: "address-level2", required: true })}
				{input("zip", "PSČ", { autoComplete: "postal-code", inputMode: "numeric", required: true })}
				<div className="sm:col-span-2">
					{input("phone", "Telefón pre dopravcu", { autoComplete: "tel", inputMode: "tel" })}
				</div>
				<div className="sm:col-span-2">
					<Field
						id={`${baseId}-note`}
						label="Poznámka"
						hint="Napríklad rozmery balíka, poschodie alebo kedy vám vyzdvihnutie vyhovuje."
						error={problems.note}
					>
						{(describedBy, invalid) => (
							<textarea
								id={`${baseId}-note`}
								name="note"
								rows={3}
								value={draft.note}
								aria-invalid={invalid || undefined}
								aria-describedby={describedBy}
								className={`${inputBase} ${invalid ? invalidRing : ""}`}
								onChange={(event) => setDraft({ ...draft, note: event.target.value })}
							/>
						)}
					</Field>
				</div>
			</div>
			<button type="button" className={primaryButton} disabled={busy} onClick={send}>
				{busy ? "Odosielame…" : "Požiadať o cenu zvozu"}
			</button>
		</div>
	);
}

function Terms({ children }: { children: string }) {
	return (
		<p className="border-border-default bg-surface-card rounded-md border p-4 break-words whitespace-pre-line">
			{children}
		</p>
	);
}

/**
 * Everything after the question. A question, an offer, a consent and a booking are four things, and
 * each is said only when it happened.
 */
export function PickupProgress({
	pickup,
	contact,
	busy,
	heading: Heading,
	onDecide,
}: {
	pickup: WithdrawalCase["pickup"];
	contact: CaseContact;
	busy: boolean;
	heading: "h3" | "h4";
	onDecide: (action: CaseAction) => void;
}) {
	const { booking, quote, state } = pickup;
	const mail = (
		<a className={`${textLink} break-all`} href={`mailto:${contact.email}`}>
			{contact.email}
		</a>
	);
	const wrap = (title: string, children: React.ReactNode) => (
		<div className="text-text-primary space-y-3 text-sm" data-pickup={state}>
			<Heading className="text-base font-semibold">{title}</Heading>
			{children}
		</div>
	);

	switch (state) {
		case "none":
			return null;
		case "requested":
			return wrap(
				"O cenu zvozu ste požiadali",
				<p>
					Ponuku vám pošleme e-mailom. Zatiaľ sme nič neobjednali. Lehota na odoslanie tovaru plynie ďalej a
					poslať ho môžete aj vlastným dopravcom.
				</p>,
			);
		case "quoted": {
			const price = caseMoney(quote!.amountMinor, quote!.currency);
			const decide = (decision: "accepted" | "declined") =>
				onDecide({ type: "decideQuote", digest: quote!.digest, decision });
			return wrap(
				`Ponuka zvozu za ${price}`,
				<>
					<Terms>{quote!.terms}</Terms>
					<p>
						Ponuka platí do {noticeMoment(quote!.validUntil)}. Ak neodpoviete, nič neobjednáme a nič
						nezaplatíte.
					</p>
					{pickup.open ? (
						<div className="flex flex-wrap gap-3">
							<button
								type="button"
								className={primaryButton}
								disabled={busy}
								onClick={() => decide("accepted")}
							>
								Súhlasím so zvozom za {price} s povinnosťou platby
							</button>
							<button
								type="button"
								className={`${buttonSecondary} min-h-12 max-sm:w-full`}
								disabled={busy}
								onClick={() => decide("declined")}
							>
								Odmietnuť ponuku
							</button>
						</div>
					) : (
						<p>Online na ňu teraz odpovedať nemožno. Napíšte nám na {mail}.</p>
					)}
				</>,
			);
		}
		case "expired":
			return wrap(
				"Ponuka zvozu už neplatí",
				<p>
					Platila do {noticeMoment(quote!.validUntil)}. Nič sme neobjednali. Tovar môžete poslať vlastným
					dopravcom, o novú ponuku nám napíšte na {mail}.
				</p>,
			);
		case "declined":
			return wrap(
				"Ponuku zvozu ste odmietli",
				<p>
					Nič sme neobjednali. Tovar pošlite vlastným dopravcom, o novú ponuku nám môžete napísať na {mail}.
				</p>,
			);
		case "accepted":
			return wrap(
				"So zvozom ste súhlasili",
				<>
					<p>
						Súhlas sme dostali {noticeMoment(quote!.decidedAt ?? "")}. Zvoz ešte nie je objednaný. Keď ho
						dopravca potvrdí, pošleme vám deň vyzdvihnutia.
					</p>
					<Terms>{quote!.terms}</Terms>
					<p>Ak ste si to rozmysleli, napíšte nám čo najskôr na {mail}. Nový zvoz neobjednávajte.</p>
				</>,
			);
		case "booked":
			return wrap(
				"Zvoz je objednaný",
				<>
					<dl className="space-y-1">
						{[
							["Dopravca", booking!.carrier],
							["Číslo objednávky dopravcu", booking!.carrierReference],
							["Deň vyzdvihnutia", noticeDate(booking!.collectOn)],
						].map(([label, value]) => (
							<div key={label} className="flex flex-wrap gap-x-2">
								<dt>{label}:</dt>
								<dd className="font-semibold break-all">{value}</dd>
							</div>
						))}
					</dl>
					{quote ? <Terms>{quote.terms}</Terms> : null}
					<p>Ak sa niečo zmenilo, napíšte nám na {mail}. Nový zvoz neobjednávajte.</p>
				</>,
			);
	}
}
