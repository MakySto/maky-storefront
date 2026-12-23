"use client";

import { useId, useState, type ReactNode } from "react";
import { type CaseAction, type WithdrawalCase } from "@/lib/withdrawal/case/case";
import { Notice, noticeDate, noticeMoment, textLink } from "../notice/notice-parts";
import { buttonSecondary } from "../withdrawal-field";
import { AMOUNT_UNKNOWN, caseMoney, caseStatusText, nextStepText, receivedText } from "./case-text";
import { OwnCarrierSteps, type CaseContact } from "./own-carrier";
import { PickupProgress, PickupRequest } from "./pickup";
import { type CaseProblem } from "./use-case";

export function CaseProblemNote({ problem }: { problem: CaseProblem }) {
	switch (problem.status) {
		case "changed":
			return (
				<Notice title="Ponuka alebo stav prípadu sa medzitým zmenili">
					<p>Vašu odpoveď sme neuložili. Skontrolujte aktuálne znenie nižšie.</p>
				</Notice>
			);
		case "blocked":
			return (
				<Notice title="Priveľa pokusov za krátky čas">
					<p>Skúste to znova o {Math.max(1, Math.ceil(problem.retryAfterSeconds / 60))} min.</p>
				</Notice>
			);
		case "invalid":
			return (
				<Notice title="Údaje sa nepodarilo uložiť">
					<p>Skontrolujte ich a skúste to znova.</p>
				</Notice>
			);
		case "off":
			return (
				<Notice title="Online odpoveď je teraz vypnutá">
					<p>Nič sme neuložili. Napíšte nám e-mailom.</p>
				</Notice>
			);
		case "denied":
			return (
				<Notice title="Prístup k prípadu už neplatí">
					<p>Nič sme neuložili. Vyžiadajte si nový odkaz alebo nám napíšte.</p>
				</Notice>
			);
		case "unavailable":
			return problem.answering ? (
				<Notice title="Nevieme overiť, či sa odpoveď uložila">
					<p>Skúste ju poslať znova. Tá istá odpoveď sa uloží iba raz.</p>
				</Notice>
			) : (
				<Notice title="Stav teraz nevieme načítať">
					<p>Vaše oznámenie je prijaté a nič sa s ním nestalo. Skúste to o chvíľu.</p>
				</Notice>
			);
	}
}

/**
 * The two ways back for the goods. Neither is chosen, neither has to be: the notice is complete
 * without them. A pickup is offered only while the shop really takes such a question.
 */
export function ReturnWays({
	submissionNumber,
	returnBy,
	contact,
	busy,
	pickup,
	onAct,
}: {
	submissionNumber: string;
	returnBy: string | null;
	contact: CaseContact;
	busy: boolean;
	/** `null` while it is not known or not offered. */
	pickup: WithdrawalCase["pickup"] | null;
	onAct: (action: CaseAction) => void;
}) {
	const baseId = useId();
	const [open, setOpen] = useState<"own" | "pickup" | null>(null);
	const canAsk = pickup?.state === "none" && pickup.open;
	const way = (id: "own" | "pickup", label: string) => (
		<button
			type="button"
			aria-expanded={open === id}
			aria-controls={`${baseId}-way`}
			className={`${buttonSecondary} min-h-12 max-sm:w-full ${open === id ? "border-brand" : ""}`}
			onClick={() => setOpen(open === id ? null : id)}
		>
			{label}
		</button>
	);
	const showOwn = open === "own";
	const showRequest = open === "pickup" && canAsk;
	return (
		<div className="space-y-4">
			<div className="flex flex-wrap gap-3">
				{way("own", "Pošlem vlastným dopravcom")}
				{canAsk ? way("pickup", "Požiadať o cenu zvozu") : null}
			</div>
			<div
				id={`${baseId}-way`}
				hidden={!showOwn && !showRequest}
				className="border-border-default rounded-md border p-4"
			>
				{showOwn ? (
					<OwnCarrierSteps submissionNumber={submissionNumber} returnBy={returnBy} contact={contact} />
				) : null}
				{showRequest ? <PickupRequest busy={busy} onSend={onAct} /> : null}
			</div>
			<p className="text-text-primary text-sm">
				Ak ste tovar ešte nedostali, nič neposielajte. Preveríme stav zásielky a ozveme sa vám.
			</p>
		</div>
	);
}

function Row({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div>
			<dt className="text-text-secondary">{label}</dt>
			<dd className="text-text-primary break-words">{children}</dd>
		</div>
	);
}

const LONG_LIST = 6;

function Goods({ goods }: { goods: WithdrawalCase["goods"] }) {
	const arrived = goods.lines.some((line) => line.received > 0);
	const list = (
		<ul className="space-y-1">
			{goods.lines.map((line, index) => (
				<li key={index}>
					{line.quantity > 0 ? `${line.quantity} × ` : ""}
					{line.name}
					{arrived ? <span className="text-text-secondary"> ({receivedText(line)})</span> : null}
				</li>
			))}
		</ul>
	);
	if (goods.lines.length <= LONG_LIST) return list;
	return (
		<details>
			<summary className="focus-visible:ring-focus-ring min-h-11 cursor-pointer content-center rounded-md focus-visible:ring-2 focus-visible:outline-none">
				Zobraziť položky ({goods.lines.length})
			</summary>
			{list}
		</details>
	);
}

/** One case: what is known, since when, and the one thing to do next. */
export function CaseCard({
	item,
	contact,
	busy,
	problem,
	onAct,
}: {
	item: WithdrawalCase;
	contact: CaseContact;
	busy: boolean;
	problem: CaseProblem | null;
	onAct: (action: CaseAction) => void;
}) {
	const { goods, payments, pickup } = item;
	const finished = ["closed", "refunded", "rejected"].includes(item.status);
	const undecided = item.next === "sendGoods" || item.next === "answerQuote";
	return (
		<article
			className="border-border-default bg-surface-card space-y-5 rounded-md border p-5"
			data-case={item.submissionNumber}
			data-status={item.status}
		>
			<header className="space-y-1">
				<p className="text-text-secondary text-sm">
					Odstúpenie {item.submissionNumber}, nákup {item.orderNumber}
				</p>
				<h2 className="text-text-primary text-xl font-semibold">{caseStatusText(item)}</h2>
				<p className="text-text-secondary text-sm">Naposledy zmenené {noticeMoment(item.updatedAt)}</p>
			</header>

			{problem?.answering ? <CaseProblemNote problem={problem} /> : null}

			<div
				className="border-border-default bg-surface-muted rounded-md border p-4 text-sm"
				data-testid="next-step"
			>
				<p className="text-text-primary font-semibold">Ďalší krok</p>
				<p className="text-text-primary mt-1">{nextStepText(item)}</p>
			</div>

			<PickupProgress pickup={pickup} contact={contact} busy={busy} heading="h3" onDecide={onAct} />
			{undecided ? (
				<ReturnWays
					submissionNumber={item.submissionNumber}
					returnBy={item.returnBy}
					contact={contact}
					busy={busy}
					pickup={pickup}
					onAct={onAct}
				/>
			) : null}

			<dl className="space-y-3 text-sm">
				<Row label="Oznámenie odoslané">{noticeMoment(item.sentAt ?? item.receivedAt)}</Row>
				{goods.lines.length > 0 ? (
					<Row label="Vracaný tovar">
						<Goods goods={goods} />
					</Row>
				) : null}
				{goods.dispatchedOn ? <Row label="Dôkaz o odoslaní">{noticeDate(goods.dispatchedOn)}</Row> : null}
				{goods.receivedOn ? <Row label="Tovar prijatý">{noticeDate(goods.receivedOn)}</Row> : null}
				{payments.length > 0 ? (
					<Row label="Vrátená platba">
						<ul className="space-y-1">
							{payments.map((payment, index) => (
								<li key={index}>
									<strong>{caseMoney(payment.amountMinor, payment.currency)}</strong> dňa{" "}
									{noticeDate(payment.paidAt)}
								</li>
							))}
						</ul>
					</Row>
				) : finished ? null : (
					<Row label="Vrátenie platby">{AMOUNT_UNKNOWN}</Row>
				)}
			</dl>

			<p className="text-text-secondary text-sm">
				Potrebujete niečo zmeniť alebo doplniť? Napíšte nám na{" "}
				<a className={`${textLink} break-all`} href={`mailto:${contact.email}`}>
					{contact.email}
				</a>{" "}
				a uveďte číslo {item.submissionNumber}. Pôvodné potvrdenie sa nemení.
			</p>
		</article>
	);
}
