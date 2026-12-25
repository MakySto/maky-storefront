"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { type CaseAnswer, type CaseLinkAnswer } from "@/lib/withdrawal/case/case";
import { ACCESS_FRAGMENT } from "@/ui/components/analytics-url-redaction";
import { askShop } from "../notice/notice-api";
import { Notice, primaryButton, textLink } from "../notice/notice-parts";
import { buttonSecondary, Field, inputBase, invalidRing } from "../withdrawal-field";
import { CaseCard, CaseProblemNote } from "./case-card";
import { type CaseContact } from "./own-carrier";
import { useCase, type CaseProblem } from "./use-case";

const TOKEN = new RegExp(`^#${ACCESS_FRAGMENT}([0-9a-f]{64})$`);

/** An answer that says nothing about the key: the link is as good as before, it only was not read yet. */
type NotRead = Exclude<CaseAnswer, { status: "ok" | "denied" }>;
type Access = "opening" | "open" | "none" | "refused" | NotRead;

/**
 * What the page shows after a link was exchanged. Only a refused key asks for a new link. A status that is
 * switched off, or a shop that does not answer, says so: a new link would not help, and it could not be sent.
 */
export function accessAfter(answer: CaseAnswer | null): Access {
	if (!answer || answer.status === "ok") return "open";
	return answer.status === "denied" ? "refused" : answer;
}

/**
 * The status page of one case, for a customer with a link from an e-mail.
 *
 * The link carries its key behind `#`, so it is never part of a request. This component takes it out
 * of the address at once and exchanges it for a cookie that scripts cannot read. Opening the page
 * only shows; every answer is a button of its own.
 */
export function CaseStatus({
	channel,
	contact,
	noticeHref,
}: {
	channel: string;
	contact: CaseContact;
	noticeHref: string;
}) {
	const [access, setAccess] = useState<Access>("opening");
	const started = useRef(false);
	/** The key of a link that was not read yet, for another try. Only here: it is no longer in the address. */
	const key = useRef<string | null>(null);
	const [busy, setBusy] = useState(false);

	const open = useCallback(async () => {
		const token = key.current;
		const answer = token
			? await askShop<CaseAnswer>(channel, { ask: "openCase", token }).catch(
					(): CaseAnswer => ({ status: "unavailable" }),
				)
			: null;
		const next = accessAfter(answer);
		if (typeof next === "string") key.current = null;
		setAccess(next);
	}, [channel]);

	useEffect(() => {
		// The key is taken out of the address below, so a second run of this effect would not find it.
		if (started.current) return;
		started.current = true;
		key.current = TOKEN.exec(window.location.hash)?.[1] ?? null;
		if (window.location.hash) {
			window.history.replaceState(window.history.state, "", window.location.pathname);
		}
		void open();
	}, [open]);

	useEffect(() => {
		// A second link opened in this tab changes only the part behind `#`, which loads nothing by itself.
		const openAnother = () => {
			if (TOKEN.test(window.location.hash)) window.location.reload();
		};
		window.addEventListener("hashchange", openAnother);
		return () => window.removeEventListener("hashchange", openAnother);
	}, []);

	if (access === "opening") return <Loading />;
	if (access === "open") {
		return (
			<LinkedCases
				channel={channel}
				contact={contact}
				noticeHref={noticeHref}
				onDenied={() => setAccess("none")}
			/>
		);
	}
	if (typeof access === "string") {
		return (
			<LinkRequest
				channel={channel}
				contact={contact}
				noticeHref={noticeHref}
				refused={access === "refused"}
			/>
		);
	}
	if (access.status === "off") return <SwitchedOff contact={contact} noticeHref={noticeHref} />;
	return (
		<NotLoaded
			problem={{ ...access, answering: false }}
			busy={busy}
			onRetry={() => {
				setBusy(true);
				void open().finally(() => setBusy(false));
			}}
		/>
	);
}

function NotLoaded({ problem, busy, onRetry }: { problem: CaseProblem; busy: boolean; onRetry: () => void }) {
	return (
		<div className="space-y-4" role="status">
			<CaseProblemNote problem={problem} />
			<button type="button" className={buttonSecondary} disabled={busy} onClick={onRetry}>
				{busy ? "Načítavame…" : "Skúsiť znova"}
			</button>
		</div>
	);
}

const Loading = () => (
	<p role="status" className="text-text-secondary text-sm">
		Načítavame stav odstúpenia…
	</p>
);

function LinkedCases({
	channel,
	contact,
	noticeHref,
	onDenied,
}: {
	channel: string;
	contact: CaseContact;
	noticeHref: string;
	onDenied: () => void;
}) {
	const { answer, busy, cases, problem, reload } = useCase(channel, { kind: "link" });
	const denied = problem?.status === "denied" && !cases;
	const refuse = useRef(onDenied);
	useEffect(() => {
		refuse.current = onDenied;
	});
	useEffect(() => {
		if (denied) refuse.current();
	}, [denied]);

	if (cases) {
		return (
			<div className="space-y-4">
				{cases.map((item) => (
					<CaseCard
						key={item.submissionNumber}
						item={item}
						contact={contact}
						busy={busy}
						problem={problem}
						onAct={(action) => void answer(item.submissionNumber, action)}
					/>
				))}
				{problem && !problem.answering ? <CaseProblemNote problem={problem} /> : null}
				<button type="button" className={buttonSecondary} disabled={busy} onClick={() => void reload()}>
					{busy ? "Načítavame…" : "Obnoviť stav"}
				</button>
			</div>
		);
	}
	if (!problem || denied) return <Loading />;
	if (problem.status === "off") return <SwitchedOff contact={contact} noticeHref={noticeHref} />;
	return <NotLoaded problem={problem} busy={busy} onRetry={() => void reload()} />;
}

/** Said instead of the status, on the server or once the CMS says so. The notice does not need it. */
export function SwitchedOff({ contact, noticeHref }: { contact: CaseContact; noticeHref: string }) {
	return (
		<Notice tone="info" title="Stav odstúpenia teraz online nezobrazujeme">
			<p>
				Prijaté oznámenia platia ďalej a potvrdenie máte v e-maile. Na stav sa opýtajte na{" "}
				<a className={`${textLink} break-all`} href={`mailto:${contact.email}`}>
					{contact.email}
				</a>
				. Nové oznámenie môžete poslať na stránke{" "}
				<a className={textLink} href={noticeHref}>
					Odstúpenie od zmluvy
				</a>
				.
			</p>
		</Notice>
	);
}

/** Every request gets the same answer. The link goes only to the address of the notice. */
function LinkRequest({
	channel,
	contact,
	noticeHref,
	refused,
}: {
	channel: string;
	contact: CaseContact;
	noticeHref: string;
	refused: boolean;
}) {
	const baseId = useId();
	const root = useRef<HTMLDivElement>(null);
	const [number, setNumber] = useState("");
	const [email, setEmail] = useState("");
	const [shown, setShown] = useState(false);
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState<CaseLinkAnswer | null>(null);

	const issues = {
		number: /^\s*ODS-\d{4}-\d{6}\s*$/i.test(number)
			? undefined
			: "Zadajte číslo podania z potvrdenia, napríklad ODS-2026-000123.",
		email: /^\s*\S+@\S+\.\S+\s*$/.test(email) ? undefined : "Zadajte e-mail v tvare meno@domena.sk.",
	};
	const send = async () => {
		if (issues.number || issues.email) {
			setShown(true);
			requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
			return;
		}
		setBusy(true);
		setResult(
			await askShop<CaseLinkAnswer>(channel, { ask: "caseLink", number, email }).catch(
				(): CaseLinkAnswer => ({ status: "unavailable" }),
			),
		);
		setBusy(false);
	};

	if (result?.status === "off") return <SwitchedOff contact={contact} noticeHref={noticeHref} />;
	const field = (
		name: "number" | "email",
		label: string,
		value: string,
		set: (value: string) => void,
		props: { type: string; autoComplete: string; hint: string },
	) => (
		<Field
			id={`${baseId}-${name}`}
			label={label}
			hint={props.hint}
			error={shown ? issues[name] : undefined}
			required
		>
			{(describedBy, invalid) => (
				<input
					id={`${baseId}-${name}`}
					type={props.type}
					autoComplete={props.autoComplete}
					maxLength={320}
					value={value}
					aria-required
					aria-invalid={invalid || undefined}
					aria-describedby={describedBy}
					className={`${inputBase} ${invalid ? invalidRing : ""}`}
					onChange={(event) => set(event.target.value)}
				/>
			)}
		</Field>
	);

	return (
		<div ref={root} className="space-y-5" data-testid="link-request">
			{refused ? (
				<Notice title="Odkaz už neplatí">
					<p>Mohol vypršať alebo ho nahradil novší. Pošleme vám nový.</p>
				</Notice>
			) : null}
			<div aria-live="polite">
				{result ? (
					result.status === "sent" ? (
						<Notice tone="info" title="Ak údaje patria k sebe, odkaz je na ceste">
							<p>
								Príde na e-mail uvedený v oznámení. Ak ho do niekoľkých minút nemáte, skontrolujte číslo
								podania, adresu a nevyžiadanú poštu.
							</p>
						</Notice>
					) : (
						<Notice
							title={
								result.status === "blocked" ? "Priveľa pokusov za krátky čas" : "Odkaz sa nepodarilo vyžiadať"
							}
						>
							<p>
								{result.status === "blocked"
									? `Skúste to znova o ${Math.max(1, Math.ceil(result.retryAfterSeconds / 60))} min.`
									: "Skontrolujte údaje a skúste to znova o chvíľu."}
							</p>
						</Notice>
					)
				) : null}
			</div>
			<p className="text-text-primary text-sm">
				Ak ste oznámenie poslali po prihlásení, stav nájdete v detaile objednávky. Inak vám na e-mail z
				oznámenia pošleme odkaz, ktorý otvorí iba tento jeden prípad.
			</p>
			{field("number", "Číslo podania", number, setNumber, {
				type: "text",
				autoComplete: "off",
				hint: "Nájdete ho v potvrdení, začína sa ODS.",
			})}
			{field("email", "E-mail z oznámenia", email, setEmail, {
				type: "email",
				autoComplete: "email",
				hint: "Odkaz pošleme iba na adresu, ktorú ste uviedli v oznámení.",
			})}
			<button type="button" className={primaryButton} disabled={busy} onClick={() => void send()}>
				{busy ? "Odosielame…" : "Poslať odkaz"}
			</button>
			<p className="text-text-secondary text-sm">
				Číslo nemáte? Napíšte nám na{" "}
				<a className={`${textLink} break-all`} href={`mailto:${contact.email}`}>
					{contact.email}
				</a>
				. Nové oznámenie môžete kedykoľvek poslať na stránke{" "}
				<a className={textLink} href={noticeHref}>
					Odstúpenie od zmluvy
				</a>
				.
			</p>
		</div>
	);
}
