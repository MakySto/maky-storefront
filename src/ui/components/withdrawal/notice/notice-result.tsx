"use client";

import { useRef, useState } from "react";
import {
	type CustomerEmailStatus,
	type NoticeReceipt,
	type RecoverResult,
} from "@/lib/withdrawal/notice/notice";
import { AfterNotice } from "../case/after-notice";
import { buttonSecondary } from "../withdrawal-field";
import { downloadHTML } from "../withdrawal-receipt";
import { Alternatives, noticeMoment, primaryButton, textButton, type NoticeLinks } from "./notice-parts";
import { type StepHeading } from "./notice-steps";

/**
 * A stored document of the CMS, with its buttons above it.
 *
 * It lives in a sandboxed frame and never in the page: no scripts, no forms, no navigation, no
 * referrer. `allow-same-origin` is there so that this page can print the frame and read its height.
 */
function StoredDocument({
	title,
	html,
	filename,
	printLabel,
	downloadLabel,
}: {
	title: string;
	html: string;
	filename: string;
	printLabel: string;
	downloadLabel: string;
}) {
	const frame = useRef<HTMLIFrameElement>(null);
	const [height, setHeight] = useState<number>();
	return (
		<div>
			<div className="flex flex-wrap gap-3">
				<button
					type="button"
					className={buttonSecondary}
					onClick={() => {
						frame.current?.contentWindow?.focus();
						frame.current?.contentWindow?.print();
					}}
				>
					{printLabel}
				</button>
				<button type="button" className={buttonSecondary} onClick={() => downloadHTML(html, filename)}>
					{downloadLabel}
				</button>
			</div>
			<iframe
				ref={frame}
				title={title}
				srcDoc={html}
				sandbox="allow-modals allow-same-origin"
				referrerPolicy="no-referrer"
				onLoad={() => {
					const content = frame.current?.contentDocument?.documentElement.scrollHeight;
					if (content) setHeight(content + 2);
				}}
				style={{ height: height ?? 768 }}
				className="border-border-default mt-4 w-full rounded-md border bg-white"
			/>
		</div>
	);
}

const EMAIL_STATUS: Record<CustomerEmailStatus, string> = {
	sent: "Potvrdenie sme odoslali aj na váš e-mail.",
	pending: "Potvrdenie na váš e-mail práve odosielame.",
	failed:
		"E-mail s potvrdením sa nám nepodarilo odoslať. Podanie je prijaté a nemusíte ho posielať znova. Potvrdenie si prosím stiahnite alebo vytlačte.",
	unknown:
		"Nevieme overiť, či e-mail s potvrdením odišiel. Podanie je prijaté a nemusíte ho posielať znova. Potvrdenie si pre istotu stiahnite alebo vytlačte.",
};

/** What it takes to follow the accepted notice from this browser. */
export interface FollowUp {
	readonly channel: string;
	readonly reference: string;
	readonly statusHref: string;
}

function Received({
	receipt,
	links,
	followUp,
	headingRef,
}: {
	receipt: NoticeReceipt;
	links: NoticeLinks;
	followUp: FollowUp | null;
	headingRef: StepHeading;
}) {
	const [slip, setSlip] = useState(false);
	return (
		<div className="space-y-6">
			<div className="border-status-success-border bg-status-success-bg rounded-md border p-5">
				<h3 ref={headingRef} tabIndex={-1} className="text-text-primary text-xl font-semibold outline-none">
					Oznámenie sme prijali
				</h3>
				{receipt.duplicate ? (
					<p className="text-text-primary mt-2 text-sm">
						Toto podanie už evidujeme. Tu je pôvodné potvrdenie.
					</p>
				) : null}
				<dl className="text-text-primary mt-3 space-y-1 text-sm">
					<div className="flex flex-wrap gap-x-2">
						<dt>Číslo podania:</dt>
						<dd className="font-semibold" data-testid="submission-number">
							{receipt.submissionNumber}
						</dd>
					</div>
					<div className="flex flex-wrap gap-x-2">
						<dt>Odoslané:</dt>
						<dd className="font-semibold" data-testid="notice-sent-at">
							{noticeMoment(receipt.noticeSentAt)}
						</dd>
					</div>
				</dl>
				<p className="text-text-primary mt-3 text-sm" data-testid="email-status">
					{EMAIL_STATUS[receipt.customerEmailStatus]}
				</p>
			</div>

			{followUp ? (
				<AfterNotice {...followUp} submissionNumber={receipt.submissionNumber} contact={links} />
			) : (
				<div className="text-text-primary space-y-2 text-sm">
					<h4 className="text-base font-semibold">Čo bude ďalej</h4>
					<p>
						Tovar môžete poslať vlastným dopravcom alebo nás požiadať o cenu zvozu. Na schválenie nečakajte.
						Ak sme vám neponúkli vyzdvihnutie, odošlite ho najneskôr do 14 dní od odstúpenia.
					</p>
					<p>
						Ak ste tovar ešte nedostali, preveríme stav zásielky a ozveme sa vám. Na tejto stránke už nič iné
						robiť nemusíte.
					</p>
				</div>
			)}

			<StoredDocument
				title={`Potvrdenie odstúpenia ${receipt.submissionNumber}`}
				html={receipt.printConfirmationHTML}
				filename={`potvrdenie-odstupenia-${receipt.submissionNumber}.html`}
				printLabel="Vytlačiť potvrdenie"
				downloadLabel="Stiahnuť potvrdenie"
			/>

			{receipt.parcelSlipHTML ? (
				<div className="space-y-4">
					<button
						type="button"
						aria-expanded={slip}
						onClick={() => setSlip(!slip)}
						className={buttonSecondary}
					>
						Sprievodný lístok do balíka
					</button>
					<p className="text-text-secondary text-sm">
						Lístok je nepovinný. Pomôže nám priradiť balík k vášmu podaniu. Nie je to prepravný štítok.
					</p>
					{slip ? (
						<StoredDocument
							title={`Sprievodný lístok ${receipt.submissionNumber}`}
							html={receipt.parcelSlipHTML}
							filename={`sprievodny-listok-${receipt.submissionNumber}.html`}
							printLabel="Vytlačiť lístok"
							downloadLabel="Stiahnuť lístok"
						/>
					) : null}
				</div>
			) : null}
		</div>
	);
}

interface AttemptText {
	readonly title: string;
	readonly body: string;
	/** The one thing to do next, when there is one. */
	readonly action?: { readonly label: string; readonly mode: "check" | "complete" };
	/** The customer has nothing recorded here, so a new notice is the way on. */
	readonly restart?: boolean;
}

/**
 * What is known about a confirmed attempt, and only that. "Not accepted" is never said here: the
 * attempts this component shows have all left the browser.
 */
function attemptText(result: Exclude<RecoverResult, { status: "received" | "blocked" }>): AttemptText {
	switch (result.status) {
		case "stored":
			return {
				title: "Podanie je uložené. Vaše potvrdenie sa ešte pripravuje.",
				body: "Oznámenie neposielajte znova. Potvrdenie si načítate tlačidlom nižšie, príde vám aj e-mailom.",
				action: { label: "Načítať potvrdenie", mode: "complete" },
			};
		case "missing":
			return {
				title: "Vaše podanie ešte dokončujeme",
				body: "V evidencii ho zatiaľ nemáme, ale máme ho uložené a dokončíme ho sami. Môžete ho odoslať aj hneď: pošleme presne to, čo ste potvrdili, s pôvodným časom potvrdenia.",
				action: { label: "Dokončiť pôvodné podanie", mode: "complete" },
			};
		case "conflict":
			return {
				title: "Tento pokus má odlišné údaje. Overte pôvodné podanie.",
				body: "Nič sme neprepísali. Napíšte nám, stav podania preveríme.",
			};
		case "noAttempt":
			return {
				title: "Odoslané podanie z tejto karty neevidujeme",
				body: "Ak vám prišlo potvrdenie e-mailom, podanie je prijaté a nič ďalšie robiť nemusíte. Inak vyplňte oznámenie znova.",
				restart: true,
			};
		case "denied":
			return result.signIn
				? {
						title: "Prihláste sa rovnakým účtom",
						body: "Podanie bolo odoslané po prihlásení, preto ho odhlásenému nezobrazíme. Potvrdenie sme poslali aj e-mailom.",
						restart: true,
					}
				: {
						title: "Podanie patrí k inému prihláseniu",
						body: "Z bezpečnostných dôvodov ho tu nezobrazíme. Potvrdenie sme poslali na e-mail uvedený v oznámení.",
						restart: true,
					};
		case "uncertain":
			return {
				title: "Stav podania sa zatiaľ nepodarilo overiť",
				body: result.kept
					? "Oznámenie máme uložené a dokončíme ho sami, aj keď stránku zavriete. Potvrdenie vám príde e-mailom. Nevypĺňajte ho znova, stav môžete kedykoľvek overiť tlačidlom nižšie."
					: "Zatiaľ nevieme, či sa oznámenie zaevidovalo. Nevypĺňajte ho znova. Najprv overte výsledok tlačidlom nižšie, ak nejde hneď, tak o chvíľu.",
				action: { label: "Overiť stav podania", mode: "check" },
			};
	}
}

export function AttemptResultPanel({
	result,
	busy,
	retryAfterSeconds,
	links,
	followUp,
	headingRef,
	onRecover,
	onRestart,
}: {
	/** `null` while the first look-up after opening the page is running. */
	result: Exclude<RecoverResult, { status: "blocked" }> | null;
	busy: boolean;
	retryAfterSeconds: number | null;
	links: NoticeLinks;
	followUp: FollowUp | null;
	headingRef: StepHeading;
	onRecover: (mode: "check" | "complete") => void;
	onRestart: () => void;
}) {
	if (result?.status === "received") {
		return (
			<div className="space-y-6">
				<Received receipt={result.receipt} links={links} followUp={followUp} headingRef={headingRef} />
				<button type="button" onClick={onRestart} className={textButton}>
					Podať ďalšie oznámenie
				</button>
			</div>
		);
	}

	const text = result
		? attemptText(result)
		: { title: "Overujeme stav podania", body: "Chvíľu počkajte, nič znova neposielame." };
	const action = "action" in text ? text.action : undefined;
	return (
		<div
			className="border-status-warning bg-status-warning-bg text-text-primary space-y-4 rounded-md border p-5 text-sm"
			aria-busy={busy}
			data-attempt={result?.status ?? "loading"}
		>
			<h3 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
				{text.title}
			</h3>
			<p>{text.body}</p>
			{retryAfterSeconds !== null ? (
				<p className="font-medium">
					Overovali ste príliš často. Skúste to znova o {Math.ceil(retryAfterSeconds / 60)} min.
				</p>
			) : null}
			{action ? (
				<button
					type="button"
					disabled={busy}
					onClick={() => onRecover(action.mode)}
					className={primaryButton}
				>
					{busy ? "Overujeme…" : action.label}
				</button>
			) : null}
			{result ? (
				<Alternatives
					links={links}
					lead="Ak sa blíži koniec vašej lehoty, pošlite oznámenie aj e-mailom na"
				/>
			) : null}
			{"restart" in text && text.restart ? (
				<button type="button" onClick={onRestart} className={buttonSecondary}>
					Vyplniť nové oznámenie
				</button>
			) : null}
		</div>
	);
}
