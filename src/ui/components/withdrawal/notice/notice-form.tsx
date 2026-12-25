"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import { formatOrderNumber } from "@/lib/order-number";
import { type OwnedOrder, type OwnedOrderChoice } from "@/lib/withdrawal/account-orders";
import { WITHDRAWAL_LIMITS, type WithdrawalScope } from "@/lib/withdrawal/contract";
import {
	contactProblems,
	TOO_MANY_ITEMS,
	type NoticeContact,
	type OrderProblem,
	type PrepareResult,
	type RecoverResult,
} from "@/lib/withdrawal/notice/notice";
import { type WithdrawalPrefill } from "@/lib/withdrawal/prefill";
import {
	emptyManualRow,
	manualRowProblems,
	selectedLines,
	selectionProblems,
	type LineSelection,
	type ManualRow,
} from "@/lib/withdrawal/selection";
import { navigateFragment, useFragment, WITHDRAWAL_FRAGMENT } from "../fragment";
import { buttonSecondary, Field, inputBase, invalidRing } from "../withdrawal-field";
import { ManualItemRows, OrderLinePicker } from "../withdrawal-items";
import {
	Alternatives,
	Notice,
	noticeDate,
	primaryButton,
	Progress,
	STEPS,
	Summary,
	textLink,
	type NoticeLinks,
	type StepId,
	type SummaryItem,
} from "./notice-parts";
import { noticeApi } from "./notice-api";
import { AttemptResultPanel } from "./notice-result";
import { ContactFields, ReviewStep, ScopeChoice } from "./notice-steps";
import { useSignedInChange } from "./use-signed-in-change";

/**
 * The online withdrawal in three steps: the order, the selection, the review.
 *
 * Only the button of the third step creates a notice. What it sends is not in this component: the
 * server composed it for the review and handed over a sealed token, so changing anything here can
 * only throw that review away, never change what was confirmed.
 *
 * A confirmed attempt is remembered in this tab by a name that opens nothing without the browser's
 * own cookie. After a lost answer or a reload the form therefore asks what happened to that attempt
 * instead of starting another one.
 */
export interface NoticeFormProps {
	readonly channel: string;
	readonly prefill: WithdrawalPrefill | null;
	/** The verified order whose detail the form was opened on. */
	readonly entryOrder?: OwnedOrder | null;
	readonly orders?: readonly OwnedOrderChoice[];
	readonly nextOrders?: string | null;
	/** An attempt of this browser with no known result, from a tab that is closed by now. */
	readonly unsettled?: string | null;
	readonly links: NoticeLinks;
	/** The page with the status of an accepted notice, `null` while the status is switched off. */
	readonly statusHref?: string | null;
	/** False while new notices are switched off. A confirmed one can still be looked up. */
	readonly accepting?: boolean;
}

const NONE = "";
const MANUAL = "__manual__";

type Message =
	| {
			readonly kind:
				| OrderProblem
				| "changed"
				| "expired"
				| "manual"
				| "honeypot"
				| "tooLarge"
				| "notStored"
				| "off"
				| "failed";
	  }
	| { readonly kind: "blocked"; readonly retryAfterSeconds: number };

const MESSAGES: Record<Exclude<Message["kind"], "blocked">, { title: string; body: string }> = {
	order: {
		title: "Objednávku sa nepodarilo overiť vo vašom účte",
		body: "Vyberte ju znova alebo pokračujte ručne. Nič sme neodoslali.",
	},
	selection: {
		title: "Vybrané položky nezodpovedajú objednávke",
		body: "Skontrolujte položky a počty, prípadne pokračujte ručne. Nič sme neodoslali.",
	},
	unavailable: {
		title: "Objednávku teraz nevieme overiť",
		body: "Prihlásenie mohlo vypršať alebo služba neodpovedá. Skúste to znova alebo pokračujte ručne. Nič sme neodoslali.",
	},
	changed: {
		title: "Údaje objednávky sa medzitým zmenili",
		body: "Skontrolujte výber a potvrďte nové znenie. Nič sme neodoslali.",
	},
	expired: {
		title: "Kontrola už neplatí",
		body: "Od kontroly prešiel dlhší čas. Skontrolujte oznámenie znova. Nič sme neodoslali.",
	},
	manual: {
		title: "Pokračujete ručne",
		body: "Opis nákupu a počty sme zachovali. Skontrolujte ich, sú teraz uvedené tak, ako ich napíšete.",
	},
	honeypot: {
		title: "Prehliadač vyplnil skryté pole",
		body: "Spôsobuje to automatické dopĺňanie. Pole sme vymazali, pokračujte ešte raz.",
	},
	tooLarge: {
		title: "Oznámenie je príliš dlhé",
		body: "Skráťte poznámku, vyberte celú objednávku alebo časť položiek uveďte v ďalšom oznámení.",
	},
	notStored: {
		title: "Oznámenie sa neodoslalo",
		body: "Nič sme neuložili. Skúste ho potvrdiť znova o chvíľu alebo ho pošlite inak.",
	},
	off: {
		title: "Online odstúpenie je teraz vypnuté",
		body: "Nič sme neodoslali. Oznámenie môžete poslať e-mailom alebo poštou.",
	},
	failed: {
		title: "Spojenie sa prerušilo",
		body: "Nič sme neodoslali. Skúste to znova.",
	},
};

const orderLabel = (order: OwnedOrderChoice): string =>
	`${formatOrderNumber(order.number)} z ${noticeDate(order.createdAt)}`;

export function NoticeForm({
	channel,
	prefill,
	entryOrder = null,
	orders = [],
	nextOrders = null,
	unsettled = null,
	links,
	statusHref = null,
	accepting = true,
}: NoticeFormProps) {
	const { prepare, confirm, recover, loadOrder, loadOrders } = useMemo(() => noticeApi(channel), [channel]);
	const baseId = useId();
	const id = (name: string) => `${baseId}-${name}`;
	const rootRef = useRef<HTMLDivElement>(null);
	const headingRef = useRef<HTMLHeadingElement>(null);

	const [contact, setContact] = useState<NoticeContact>({
		name: prefill?.name ?? "",
		email: prefill?.email ?? "",
		phone: prefill?.phone ?? "",
		note: "",
	});
	const [website, setWebsite] = useState("");
	const [choice, setChoice] = useState<string>(entryOrder?.id ?? NONE);
	const [order, setOrder] = useState<OwnedOrder | null>(entryOrder);
	const [choices, setChoices] = useState({ orders, next: nextOrders });
	const [loading, setLoading] = useState(false);
	const latestChoice = useRef(choice);
	const [identification, setIdentification] = useState("");
	// On a slow line a customer writes before this code has arrived. Those words are in the page and not in
	// the draft, and the first change of anything else would wipe them out.
	useEffect(() => {
		const inputs = rootRef.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
			"input, textarea",
		);
		if (!inputs) return;
		const inPage = new Map(Array.from(inputs, (input) => [input.id, input.value]));
		const written = (field: string, now: string) => inPage.get(`${baseId}-${field}`) ?? now;
		setContact((now) => ({
			name: written("name", now.name),
			email: written("email", now.email),
			phone: written("phone", now.phone),
			note: written("note", now.note),
		}));
		setIdentification((now) => written("orderNumber", now));
	}, [baseId]);
	const [scope, setScope] = useState<WithdrawalScope | "">("");
	const [selection, setSelection] = useState<LineSelection>({});
	const [rows, setRows] = useState<readonly ManualRow[]>(() => [emptyManualRow("m0")]);
	const rowCounter = useRef(1);

	const [showProblems, setShowProblems] = useState<Partial<Record<StepId, boolean>>>({});
	const [message, setMessage] = useState<Message | null>(null);
	const [announcement, setAnnouncement] = useState("");
	const [review, setReview] = useState<Extract<PrepareResult, { status: "review" }> | null>(null);
	const [busy, setBusy] = useState(false);
	const working = useRef(false);

	const [signedIn, acceptSignIn] = useSignedInChange();
	const [refusedSignIn, setRefusedSignIn] = useState<"signedOut" | "changed" | null>(null);
	const signInChange = signedIn ?? refusedSignIn;

	/* ---------- the confirmed attempt of this tab ---------- */

	// Per page, so that the result of one order is not shown on the detail of another one.
	const storageKey = `maky-withdrawal:${usePathname()}`;
	const [attempt, setAttempt] = useState<{
		readonly reference: string;
		readonly result: Exclude<RecoverResult, { status: "blocked" }> | null;
		readonly retryAfterSeconds: number | null;
	} | null>(null);

	function remember(reference: string | null): void {
		try {
			if (reference) sessionStorage.setItem(storageKey, reference);
			else sessionStorage.removeItem(storageKey);
		} catch {
			// Storage is blocked. The attempt still lives on the server under the browser's cookie.
		}
	}

	async function lookUp(reference: string, mode: "check" | "complete"): Promise<void> {
		if (working.current) return;
		working.current = true;
		setBusy(true);
		const result = await recover(reference, mode).catch(() => ({ status: "uncertain" }) as const);
		working.current = false;
		setBusy(false);
		if (result.status === "blocked") {
			setAttempt((before) => ({
				reference,
				result: before?.result ?? { status: "uncertain" },
				retryAfterSeconds: result.retryAfterSeconds,
			}));
			return;
		}
		if (result.status === "received") remember(reference);
		setAttempt({ reference, result, retryAfterSeconds: null });
	}

	// After a reload: ask, never send. Runs once for each page that has a remembered attempt.
	const lookUpRef = useRef(lookUp);
	useEffect(() => {
		lookUpRef.current = lookUp;
	});
	useEffect(() => {
		let reference: string | null = null;
		try {
			reference = sessionStorage.getItem(storageKey);
		} catch {
			// Nothing to resume.
		}
		if (reference) void lookUpRef.current(reference, "check");
	}, [storageKey]);

	/* ---------- the draft ---------- */

	const manual = !order && (choice === MANUAL || (choices.orders.length === 0 && !entryOrder));
	const orderName = order ? formatOrderNumber(order.number) : manual ? identification.trim() : "";

	const contactIssues = contactProblems(contact, manual ? identification : null);
	if (!manual && !order) contactIssues.orderNumber = "Vyberte objednávku alebo ju opíšte ručne.";
	const contactReady = Object.keys(contactIssues).length === 0;

	const lineIssues = order && scope === "selectedItems" ? selectionProblems(selection, order.lines) : {};
	const rowIssues = manual && scope === "selectedItems" ? manualRowProblems(rows) : {};
	const chosen = order ? Object.keys(selection).length : rows.length;
	const itemsIssue =
		scope !== "selectedItems"
			? undefined
			: chosen === 0
				? "Vyberte aspoň jednu položku."
				: chosen > WITHDRAWAL_LIMITS.items
					? TOO_MANY_ITEMS
					: undefined;
	const scopeIssue =
		scope === "" ? "Vyberte, či odstupujete od celej objednávky, alebo iba od časti." : undefined;
	const selectionReady =
		!scopeIssue && !itemsIssue && Object.keys(lineIssues).length + Object.keys(rowIssues).length === 0;

	/** Every change of the content ends the review that was made for the content before it. */
	function edited(): void {
		setReview(null);
		setMessage(null);
	}

	function chooseOrder(orderId: string): void {
		edited();
		latestChoice.current = orderId;
		setChoice(orderId);
		setOrder(orderId === entryOrder?.id ? entryOrder : null);
		// A different purchase is a different notice: nothing chosen for the old one carries over.
		if (scope !== "") setAnnouncement("Zmenili ste nákup. Predošlý výber sme zrušili.");
		setSelection({});
		setRows([emptyManualRow(`m${rowCounter.current++}`)]);
		setScope("");
		if (orderId === NONE || orderId === MANUAL || orderId === entryOrder?.id) return;
		setLoading(true);
		void loadOrder(orderId)
			.catch(() => null)
			.then((loaded) => {
				if (latestChoice.current !== orderId) return;
				setLoading(false);
				setOrder(loaded);
				if (!loaded) setMessage({ kind: "unavailable" });
			});
	}

	function showOlderOrders(after: string | null): void {
		setLoading(true);
		void loadOrders(after)
			.catch(() => null)
			.then((page) => {
				setLoading(false);
				if (page) {
					setChoices((before) => ({
						orders: after === null ? page.orders : [...before.orders, ...page.orders],
						next: page.next,
					}));
				}
			});
	}

	function chooseScope(next: WithdrawalScope): void {
		edited();
		const dropped = next === "wholeOrder" && scope === "selectedItems";
		if (dropped) {
			setSelection({});
			setRows([emptyManualRow(`m${rowCounter.current++}`)]);
		}
		setScope(next);
		setAnnouncement(dropped ? "Zvolili ste celú objednávku. Výber jednotlivých položiek sme zrušili." : "");
	}

	/** The purchase in the customer's own words, without anything that only the account could prove. */
	function continueByHand(): void {
		if (order) {
			setIdentification(formatOrderNumber(order.number));
			const described = order.lines.flatMap((line): ManualRow[] => {
				const quantity = selection[line.id];
				return quantity === undefined
					? []
					: [
							{
								key: `m${rowCounter.current++}`,
								productName: line.productName,
								quantity,
								sku: line.sku ?? "",
							},
						];
			});
			if (described.length > 0) setRows(described);
		}
		latestChoice.current = MANUAL;
		setChoice(MANUAL);
		setOrder(null);
		setSelection({});
		setLoading(false);
		setReview(null);
		setMessage({ kind: "manual" });
		goTo("vyber");
	}

	/* ---------- the steps ---------- */

	const requested = useFragment().slice(WITHDRAWAL_FRAGMENT.length + 1);
	const wanted: StepId =
		STEPS.find((candidate) => candidate.id === requested)?.id ?? (entryOrder ? "vyber" : "udaje");
	// A fragment can ask for a step, it cannot skip one.
	const step: StepId =
		wanted === "udaje" || !contactReady ? "udaje" : wanted === "kontrola" && review ? "kontrola" : "vyber";

	function goTo(next: StepId): void {
		navigateFragment(`${WITHDRAWAL_FRAGMENT}-${next}`);
	}

	const view = signInChange ? "signIn" : attempt ? `attempt-${attempt.result?.status ?? "loading"}` : step;
	const shownView = useRef(view);
	useEffect(() => {
		if (shownView.current === view) return;
		shownView.current = view;
		headingRef.current?.focus();
	}, [view]);

	function focusFirstProblem(): void {
		// After the render that marks the fields.
		requestAnimationFrame(() => {
			rootRef.current?.querySelector<HTMLElement>("[aria-invalid=true], [data-invalid]")?.focus();
		});
	}

	function submitContact(event: FormEvent): void {
		event.preventDefault();
		if (contactReady) {
			setMessage(null);
			goTo("vyber");
			return;
		}
		setShowProblems({ ...showProblems, udaje: true });
		focusFirstProblem();
	}

	async function submitSelection(event: FormEvent): Promise<void> {
		event.preventDefault();
		if (working.current || loading) return;
		if (!selectionReady) {
			setShowProblems({ ...showProblems, vyber: true });
			focusFirstProblem();
			return;
		}
		working.current = true;
		setBusy(true);
		setMessage(null);
		const result = await prepare({
			contact,
			order: order
				? {
						kind: "verified",
						orderId: order.id,
						lines: scope === "selectedItems" ? selectedLines(selection, order.lines) : [],
					}
				: { kind: "manual", identification, rows: scope === "selectedItems" ? rows : [] },
			scope,
			website,
		}).catch(() => ({ status: "failed" }) as const);
		working.current = false;
		setBusy(false);

		switch (result.status) {
			case "review":
				setReview(result);
				goTo("kontrola");
				return;
			case "invalid":
				// The browser runs the same checks, so this is a page older than the server.
				setShowProblems({ udaje: true, vyber: true });
				if (Object.keys(result.contact).length > 0) goTo("udaje");
				setMessage({ kind: "changed" });
				return;
			case "orderProblem":
				setMessage({ kind: result.problem });
				return;
			case "honeypot":
				setWebsite("");
				setMessage({ kind: "honeypot" });
				return;
			case "blocked":
				setMessage({ kind: "blocked", retryAfterSeconds: result.retryAfterSeconds });
				return;
			case "tooLarge":
			case "off":
			case "failed":
				setMessage({ kind: result.status });
		}
	}

	async function confirmReview(): Promise<void> {
		if (working.current || !review) return;
		working.current = true;
		setBusy(true);
		setMessage(null);
		const { reference, token } = review;
		// Before the request leaves: a reload in the middle has to know what to ask for.
		remember(reference);
		// No answer means only that nobody knows, so it is never reported as a failure.
		const result = await confirm(token).catch(() => ({ status: "uncertain" }) as const);
		working.current = false;
		setBusy(false);

		switch (result.status) {
			case "received":
			case "stored":
			case "uncertain":
			case "missing":
			case "conflict":
				setReview(null);
				setAttempt({ reference, result, retryAfterSeconds: null });
				return;
			case "notStored":
				remember(null);
				setMessage({ kind: "notStored" });
				return;
			case "blocked":
				remember(null);
				setMessage({ kind: "blocked", retryAfterSeconds: result.retryAfterSeconds });
				return;
			case "off":
				remember(null);
				setMessage({ kind: "off" });
				return;
			case "sessionLost":
			case "identityChanged":
				remember(null);
				setReview(null);
				setRefusedSignIn(result.status === "sessionLost" ? "signedOut" : "changed");
				return;
			case "reviewAgain":
			case "orderProblem":
				remember(null);
				setReview(null);
				setMessage({ kind: result.status === "orderProblem" ? result.problem : result.reason });
				goTo("vyber");
		}
	}

	function restart(): void {
		remember(null);
		setAttempt(null);
		setReview(null);
		setMessage(null);
		setScope("");
		setSelection({});
		setRows([emptyManualRow(`m${rowCounter.current++}`)]);
		setShowProblems({});
		navigateFragment(WITHDRAWAL_FRAGMENT);
	}

	/* ---------- what is shown ---------- */

	if (signInChange) {
		const signedOut = signInChange === "signedOut";
		return (
			<div ref={rootRef} className="space-y-4" data-view="signIn">
				<div className="border-status-warning bg-status-warning-bg text-text-primary space-y-4 rounded-md border p-5 text-sm">
					<h3 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
						{signedOut ? "Boli ste odhlásení" : "Prihlásenie sa zmenilo"}
					</h3>
					<p>
						{signedOut
							? attempt
								? "Podanie bolo odoslané po prihlásení, preto ho odhlásenému nezobrazíme. Prihláste sa znova tým istým účtom."
								: "Nič sme neodoslali. Môžete pokračovať bez prihlásenia: opis nákupu a počty zachováme a oznámenie si znova skontrolujete."
							: "V prehliadači je teraz prihlásený iný zákazník, preto sme rozpracované údaje skryli. Nič sme neodoslali."}
					</p>
					<div className="flex flex-wrap gap-3">
						{signedOut && !attempt ? (
							<button
								type="button"
								className={primaryButton}
								onClick={() => {
									acceptSignIn();
									setRefusedSignIn(null);
									continueByHand();
								}}
							>
								Pokračovať ručne
							</button>
						) : null}
						<button type="button" className={buttonSecondary} onClick={() => window.location.reload()}>
							{signedOut ? "Načítať stránku znova" : "Začať nové oznámenie"}
						</button>
					</div>
				</div>
			</div>
		);
	}

	if (attempt) {
		return (
			<div ref={rootRef} data-view={view}>
				<AttemptResultPanel
					result={attempt.result}
					busy={busy}
					retryAfterSeconds={attempt.retryAfterSeconds}
					links={links}
					followUp={statusHref ? { channel, reference: attempt.reference, statusHref } : null}
					headingRef={headingRef}
					onRecover={(mode) => void lookUp(attempt.reference, mode)}
					onRestart={restart}
				/>
			</div>
		);
	}

	const unsettledNotice = unsettled ? (
		<Notice title="Máte potvrdené podanie, ktorého výsledok ste tu ešte nevideli">
			<p>Nevypĺňajte ho znova. Overenie nič nové neodošle.</p>
			<button
				type="button"
				disabled={busy}
				className={buttonSecondary}
				onClick={() => void lookUp(unsettled, "check")}
			>
				Overiť stav podania
			</button>
		</Notice>
	) : null;
	if (!accepting) return unsettledNotice;

	const summaryItems: SummaryItem[] =
		scope !== "selectedItems"
			? []
			: order
				? order.lines.flatMap((line) => {
						const quantity = selection[line.id];
						return quantity === undefined ? [] : [{ key: line.id, name: line.productName, quantity }];
					})
				: rows
						.filter((row) => row.productName.trim() !== "" || row.sku.trim() !== "")
						.map((row) => ({
							key: row.key,
							name: row.productName.trim() || row.sku.trim(),
							quantity: row.quantity,
						}));
	const orderedOn = order ? noticeDate(order.createdAt) : null;
	const orderIssue = showProblems.udaje ? contactIssues.orderNumber : undefined;

	const messageBox = message ? (
		<Notice
			tone={message.kind === "manual" ? "info" : "warning"}
			title={message.kind === "blocked" ? "Priveľa pokusov za krátky čas" : MESSAGES[message.kind].title}
		>
			<p>
				{message.kind === "blocked"
					? `Nič sme neodoslali. Skúste to znova o ${Math.max(
							1,
							Math.ceil(message.retryAfterSeconds / 60),
						)} min.`
					: MESSAGES[message.kind].body}
			</p>
			{message.kind === "order" || message.kind === "selection" || message.kind === "unavailable" ? (
				<button type="button" onClick={continueByHand} className={buttonSecondary}>
					Pokračovať ručne
				</button>
			) : null}
			{["notStored", "off", "blocked", "failed", "tooLarge", "unavailable"].includes(message.kind) ? (
				<Alternatives links={links} lead="Oznámenie môžete kedykoľvek poslať aj e-mailom na" />
			) : null}
		</Notice>
	) : null;

	const summary = (next: string) => (
		<Summary
			order={orderName}
			orderedOn={orderedOn}
			scope={scope === "wholeOrder" ? "Celá objednávka" : scope === "selectedItems" ? "Vybrané položky" : ""}
			items={summaryItems}
			next={next}
		/>
	);

	return (
		<div ref={rootRef} className="@container space-y-6" data-view={view}>
			{unsettledNotice}
			<Progress current={step} />
			<div role="status" aria-live="polite" className="sr-only">
				{announcement}
				{step === "vyber" && scope === "selectedItems" ? ` Vybrané položky: ${summaryItems.length}.` : ""}
			</div>
			<div role="alert">{messageBox}</div>

			{step === "udaje" ? (
				<form
					noValidate
					onSubmit={submitContact}
					className="grid items-start gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] @3xl:gap-x-10"
				>
					<div className="space-y-6 @3xl:col-start-1">
						<div>
							<h3
								ref={headingRef}
								tabIndex={-1}
								className="text-text-primary text-xl font-semibold outline-none"
							>
								Kto odstupuje a od ktorého nákupu
							</h3>
							<p className="text-text-secondary mt-1 text-sm">
								Údaje použijeme na prijatie oznámenia, priradenie k nákupu a zaslanie potvrdenia.
							</p>
						</div>

						<ContactFields
							contact={contact}
							problems={showProblems.udaje ? contactIssues : {}}
							onChange={(next) => {
								edited();
								setContact(next);
							}}
							id={id}
						>
							<fieldset className="space-y-4">
								<legend className="text-text-primary mb-1 text-base font-semibold">Nákup</legend>
								{entryOrder && choice === entryOrder.id ? (
									<div className="border-border-default bg-surface-card flex flex-wrap items-center justify-between gap-3 rounded-md border p-4 text-sm">
										<p>
											<strong className="text-text-primary">{formatOrderNumber(entryOrder.number)}</strong>
											<span className="text-text-secondary"> z {noticeDate(entryOrder.createdAt)}</span>
										</p>
										<button
											type="button"
											className={buttonSecondary}
											onClick={() => {
												chooseOrder(NONE);
												if (choices.orders.length === 0) showOlderOrders(null);
											}}
										>
											Zmeniť objednávku
										</button>
									</div>
								) : choices.orders.length > 0 || entryOrder ? (
									<Field
										id={id("order")}
										label="Objednávka"
										required
										hint="Ak ju v zozname nevidíte, vyberte poslednú možnosť a opíšte nákup ručne."
										error={manual ? undefined : orderIssue}
									>
										{(describedBy, invalid) => (
											<div className="space-y-2">
												<select
													id={id("order")}
													value={choice}
													onChange={(event) => chooseOrder(event.target.value)}
													aria-required="true"
													aria-invalid={invalid || undefined}
													aria-describedby={describedBy}
													className={`${inputBase} ${invalid ? invalidRing : ""}`}
												>
													<option value={NONE}>Vyberte objednávku</option>
													{entryOrder &&
													!choices.orders.some(({ id: listed }) => listed === entryOrder.id) ? (
														<option value={entryOrder.id}>{orderLabel(entryOrder)}</option>
													) : null}
													{choices.orders.map((listed) => (
														<option key={listed.id} value={listed.id}>
															{orderLabel(listed)}
														</option>
													))}
													<option value={MANUAL}>Nákup tu nie je, opíšem ho ručne</option>
												</select>
												{choices.next ? (
													<button
														type="button"
														disabled={loading}
														onClick={() => showOlderOrders(choices.next)}
														className={buttonSecondary}
													>
														Zobraziť staršie objednávky
													</button>
												) : null}
											</div>
										)}
									</Field>
								) : null}

								{manual ? (
									<Field
										id={id("orderNumber")}
										label="Číslo objednávky alebo opis nákupu"
										required
										hint="Napríklad 4821, ORD-4821 alebo „strešný nosič, nákup 5. 12.“. Uveďte, čo viete."
										error={orderIssue}
									>
										{(describedBy, invalid) => (
											<input
												id={id("orderNumber")}
												type="text"
												autoComplete="off"
												value={identification}
												onChange={(event) => {
													edited();
													setIdentification(event.target.value);
												}}
												aria-required="true"
												aria-invalid={invalid || undefined}
												aria-describedby={describedBy}
												className={`${inputBase} ${invalid ? invalidRing : ""}`}
											/>
										)}
									</Field>
								) : null}
							</fieldset>
						</ContactFields>

						{/* A field no person sees and no screen reader announces. */}
						<div className="absolute left-[-9999px] h-0 w-0 overflow-hidden" aria-hidden="true">
							<label htmlFor={id("website")}>Nevypĺňajte</label>
							<input
								id={id("website")}
								type="text"
								tabIndex={-1}
								autoComplete="off"
								value={website}
								onChange={(event) => setWebsite(event.target.value)}
							/>
						</div>
					</div>
					<div className="@3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 @3xl:h-full">
						{summary("Vyberiete, či vraciate všetko alebo iba časť.")}
					</div>
					<div className="space-y-4 @3xl:col-start-1">
						<button type="submit" disabled={loading} className={primaryButton}>
							{loading ? "Načítavame…" : "Pokračovať na výber"}
						</button>
						<ComplaintHint href={links.complaintHref} />
					</div>
				</form>
			) : null}

			{step === "vyber" ? (
				<form
					noValidate
					onSubmit={(event) => void submitSelection(event)}
					className="grid items-start gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] @3xl:gap-x-10"
				>
					<div className="space-y-6 @3xl:col-start-1">
						<div>
							<h3
								ref={headingRef}
								tabIndex={-1}
								className="text-text-primary text-xl font-semibold outline-none"
							>
								Od čoho odstupujete
							</h3>
							<p className="text-text-secondary mt-1 text-sm break-words">
								{order ? `Objednávka ${orderName} z ${orderedOn}` : `Nákup: ${orderName}`}
							</p>
						</div>

						<ScopeChoice
							scope={scope}
							problem={showProblems.vyber ? scopeIssue : undefined}
							onChange={chooseScope}
							id={id}
						/>

						{scope === "selectedItems" ? (
							<fieldset>
								<legend className="text-text-primary mb-3 text-base font-semibold">
									{order ? "Vyberte položky a počty" : "Uveďte položky a počty"}
								</legend>
								{order ? (
									<OrderLinePicker
										lines={order.lines}
										selection={selection}
										problems={lineIssues}
										onChange={(next) => {
											edited();
											setSelection(next);
										}}
									/>
								) : (
									<ManualItemRows
										rows={rows}
										problems={showProblems.vyber ? rowIssues : {}}
										onChange={(next) => {
											edited();
											setRows(next);
										}}
										nextKey={() => `m${rowCounter.current++}`}
									/>
								)}
								{showProblems.vyber && itemsIssue ? (
									<p
										tabIndex={-1}
										data-invalid=""
										className="text-status-danger mt-3 text-sm font-medium outline-none"
									>
										{itemsIssue}
									</p>
								) : null}
							</fieldset>
						) : null}
					</div>
					<div className="@3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 @3xl:h-full">
						{summary("Ukážeme vám presné znenie. Odošle sa až po vašom potvrdení.")}
					</div>
					<div className="space-y-4 @3xl:col-start-1">
						<button type="submit" disabled={busy} className={primaryButton}>
							{busy ? "Pripravujeme kontrolu…" : "Skontrolovať odstúpenie"}
						</button>
						<div>
							<button type="button" onClick={() => goTo("udaje")} className={buttonSecondary}>
								{entryOrder ? "Upraviť kontakt alebo nákup" : "Späť"}
							</button>
						</div>
						<ComplaintHint href={links.complaintHref} />
					</div>
				</form>
			) : null}

			{step === "kontrola" && review ? (
				<div className="grid items-start gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] @3xl:gap-x-10">
					<ReviewStep
						review={review.review}
						orderedOn={order?.createdAt ?? null}
						confirming={busy}
						privacyHref={links.privacyHref}
						headingRef={headingRef}
						onConfirm={() => void confirmReview()}
						onEditContact={() => goTo("udaje")}
						onBack={() => goTo("vyber")}
					/>
					<section
						aria-label="Čo sa stane po potvrdení"
						className="border-border-default bg-surface-muted text-text-primary rounded-md border p-4 text-sm @3xl:sticky @3xl:top-24"
					>
						<h4 className="font-semibold">Po potvrdení</h4>
						<ol className="mt-3 list-decimal space-y-2 pl-5">
							<li>Hneď uvidíte číslo podania a potvrdenie na stiahnutie.</li>
							<li>To isté potvrdenie dostanete e-mailom.</li>
							<li>
								Tovar pošlete sami alebo nás požiadate o cenu zvozu. Zvoz neobjednávame bez vášho súhlasu.
							</li>
						</ol>
					</section>
				</div>
			) : null}
		</div>
	);
}

/** A defect has other rules. The way there opens beside the form, so nothing filled in is lost. */
function ComplaintHint({ href }: { href: string }) {
	return (
		<p className="text-text-secondary text-sm">
			Je tovar chybný alebo poškodený?{" "}
			<a className={textLink} href={href} target="_blank" rel="noopener">
				Postupujte podľa reklamácie
			</a>{" "}
			(otvorí sa v novej karte).
		</p>
	);
}
