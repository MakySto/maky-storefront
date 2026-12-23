"use client";

import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import {
	type OrderProblem,
	type WithdrawalFormState,
	type WithdrawalReceipt,
} from "@/app/[channel]/(main)/odstupenie-od-zmluvy/actions";
import { formatOrderNumber } from "@/lib/order-number";
import {
	type OwnedOrder,
	type OwnedOrderChoice,
	type OwnedOrderChoices,
} from "@/lib/withdrawal/account-orders";
import { withdrawalCustomerStatement, type WithdrawalScope } from "@/lib/withdrawal/contract";
import {
	emptyManualRow,
	manualRowProblems,
	selectedLines,
	selectionProblems,
	type LineSelection,
	type ManualRow,
} from "@/lib/withdrawal/selection";
import { buttonSecondary, Field, inputBase, invalidRing } from "./withdrawal-field";
import { ManualItemRows, OrderLinePicker } from "./withdrawal-items";
import { WithdrawalReceiptPanel } from "./withdrawal-receipt";

/**
 * The § 20a online withdrawal function.
 *
 * One form, two modes. A guest types an order number and, for a partial withdrawal,
 * lists the items by hand; a signed-in customer picks from their own orders and ticks
 * individual lines. Both produce the same body and the same record — the account mode
 * saves typing, it does not grant a different right, and nothing here may make signing
 * in feel like a precondition.
 *
 * That is why the manual item rows exist at all. Describing the goods in the note was
 * not equivalent: the backend requires `items[]` when the scope is `selectedItems`, so
 * a guest without structured rows simply could not make a partial withdrawal — a right
 * the law gives them regardless of whether they have an account.
 *
 * ## The order comes from where the customer came from
 *
 * `entryOrder` is the order whose detail the form was opened on, verified by the server.
 * Without it nothing is chosen, not even when the customer has a single order, and the
 * scope is never chosen at all. This form used to start with `orders[0]` and "the whole
 * order", so a customer who came from an older order withdrew from the newest one.
 *
 * The result is rendered from action state rather than by navigating to a success URL.
 * A URL would put a submission number and, in any careless version, the notice itself
 * into browser history, referrers and any shared link.
 */

export interface WithdrawalFormProps {
	/** Freshly minted on the server for this render. One id per form attempt. */
	readonly submissionId: string;
	readonly action: (state: WithdrawalFormState, formData: FormData) => Promise<WithdrawalFormState>;
	readonly prefill: {
		readonly name: string;
		readonly email: string;
		readonly phone: string | null;
	} | null;
	/** The verified order this form was opened from, with its lines. */
	readonly entryOrder?: OwnedOrder | null;
	/** Numbers and dates to choose from. The lines of an order are read when it is chosen. */
	readonly orders: readonly OwnedOrderChoice[];
	readonly nextOrders?: string | null;
	readonly loadOrder?: (orderId: string) => Promise<OwnedOrder | null>;
	readonly loadOrders?: (after: string | null) => Promise<OwnedOrderChoices>;
	readonly alternatives: { readonly email: string; readonly postalAddress: string };
	readonly modelFormHref: string;
}

const NONE = "";
const MANUAL = "__manual__";

function SubmitButton({ retry }: { retry: boolean }) {
	// useFormStatus is the double-click guard. It is a courtesy only — the authoritative
	// idempotency gate is the unique submissionId index in the database, because a
	// disabled button does nothing about a retry after a timeout or a second tab.
	const { pending } = useFormStatus();
	return (
		<button
			type="submit"
			disabled={pending}
			className="bg-action-primary text-action-primary-text hover:bg-action-primary-hover focus-visible:ring-focus-ring inline-flex min-h-11 w-full items-center justify-center rounded-md px-6 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60 sm:w-auto"
		>
			{pending ? "Odosielam…" : retry ? "Znova overiť podanie" : "Potvrdiť odstúpenie od zmluvy"}
		</button>
	);
}

const FAILURE_TEXT: Record<string, { title: string; body: string }> = {
	conflict: {
		title: "Formulár je neaktuálny.",
		body: "Vyzerá to, že táto stránka bola otvorená dlhšie a údaje sa medzitým zmenili. Načítajte ju prosím znova a odošlite odstúpenie ešte raz.",
	},
	tooLarge: {
		title: "Formulár je príliš dlhý.",
		body: "Skráťte prosím poznámku alebo zoznam položiek a skúste to znova.",
	},
	unavailable: {
		title: "Odstúpenie sa nepodarilo uložiť.",
		body: "Vaše oznámenie sme neprijali. Skúste to prosím znova, alebo nám odstúpenie pošlite jednou z ciest nižšie — sú rovnocenné.",
	},
};

const ORDER_PROBLEM_TEXT: Record<OrderProblem, { title: string; body: string }> = {
	order: {
		title: "Objednávku sa nepodarilo overiť vo vašom účte.",
		body: "Vyberte ju znova alebo pokračujte ručne. Nič sme neodoslali.",
	},
	selection: {
		title: "Vybrané položky nezodpovedajú objednávke.",
		body: "Skontrolujte položky a počty a odošlite odstúpenie znova. Nič sme neodoslali.",
	},
	unavailable: {
		title: "Vašu objednávku teraz nevieme overiť.",
		body: "Prihlásenie mohlo vypršať alebo služba neodpovedá. Skúste to znova alebo pokračujte ručne. Nič sme neodoslali.",
	},
};

const orderDate = (iso: string): string => {
	const date = new Date(iso);
	return Number.isNaN(date.getTime())
		? ""
		: new Intl.DateTimeFormat("sk-SK", { dateStyle: "medium", timeZone: "Europe/Bratislava" }).format(date);
};

export function WithdrawalForm({
	submissionId,
	action,
	prefill,
	entryOrder = null,
	orders,
	nextOrders = null,
	loadOrder,
	loadOrders,
	alternatives,
	modelFormHref,
}: WithdrawalFormProps) {
	const [state, formAction] = useActionState<WithdrawalFormState, FormData>(action, { status: "idle" });
	const baseId = useId();
	const formRef = useRef<HTMLFormElement>(null);

	// Every field is controlled. React resets the uncontrolled ones of a form when its action
	// returns, and a customer who has to correct one field must not lose the others.
	const [name, setName] = useState(prefill?.name ?? "");
	const [email, setEmail] = useState(prefill?.email ?? "");
	const [phone, setPhone] = useState(prefill?.phone ?? "");
	const [note, setNote] = useState("");

	const [choice, setChoice] = useState<string>(entryOrder?.id ?? NONE);
	const [selectedOrder, setSelectedOrder] = useState<OwnedOrder | null>(entryOrder);
	const [choices, setChoices] = useState({ orders, next: nextOrders });
	const [orderUnavailable, setOrderUnavailable] = useState(false);
	const [loadingOrder, startLoading] = useTransition();
	const latestChoice = useRef(choice);

	const [scope, setScope] = useState<WithdrawalScope | "">("");
	const [selection, setSelection] = useState<LineSelection>({});
	const [manualOrderNumber, setManualOrderNumber] = useState("");
	const [manualItems, setManualItems] = useState<ManualRow[]>(() => [emptyManualRow("m0")]);
	const manualCounter = useRef(1);
	const [rowsChecked, setRowsChecked] = useState(false);

	const manual = !selectedOrder && (choice === MANUAL || (orders.length === 0 && !entryOrder));
	const orderNumber = selectedOrder ? formatOrderNumber(selectedOrder.number) : manualOrderNumber;
	const statementOrderNumber = orderNumber.trim() || "[číslo objednávky]";
	const customerStatement = scope ? withdrawalCustomerStatement(statementOrderNumber, scope) : null;

	/** A different order is a different notice: its lines and quantities do not carry over. */
	function chooseOrder(orderId: string): void {
		latestChoice.current = orderId;
		setChoice(orderId);
		setSelectedOrder(null);
		setSelection({});
		setRowsChecked(false);
		setScope("");
		setOrderUnavailable(false);
		if (orderId === NONE || orderId === MANUAL || !loadOrder) return;
		startLoading(async () => {
			const order = await loadOrder(orderId).catch(() => null);
			if (latestChoice.current !== orderId) return;
			setSelectedOrder(order);
			setOrderUnavailable(order === null);
		});
	}

	function loadMoreOrders(after: string | null): void {
		if (!loadOrders) return;
		startLoading(async () => {
			const page = await loadOrders(after).catch(() => null);
			if (page) setChoices((now) => ({ orders: [...now.orders, ...page.orders], next: page.next }));
		});
	}

	/**
	 * Continue by hand with what is already on the screen. The description and the counts stay,
	 * the internal ids do not, and the customer sees the manual version before sending it.
	 */
	function continueManually(): void {
		if (selectedOrder) {
			setManualOrderNumber(formatOrderNumber(selectedOrder.number));
			const rows = selectedOrder.lines
				.filter((line) => line.id in selection)
				.map((line) => ({
					key: `m${manualCounter.current++}`,
					productName: line.productName,
					quantity: selection[line.id] ?? "",
					sku: line.sku ?? "",
				}));
			if (rows.length > 0) setManualItems(rows);
		}
		latestChoice.current = MANUAL;
		setChoice(MANUAL);
		setSelectedOrder(null);
		setSelection({});
		setRowsChecked(false);
		setOrderUnavailable(false);
	}

	const errors = state.status === "invalid" ? state.errors : undefined;

	// Focus the first field the server rejected. The server decides which one, because
	// only it knows the authoritative order of validation.
	useEffect(() => {
		if (state.status !== "invalid") return;
		const target = formRef.current?.querySelector<HTMLElement>(`[data-field="${state.focus}"]`);
		target?.focus();
	}, [state]);

	if (state.status === "received") {
		return <WithdrawalReceiptPanel receipt={state.receipt as WithdrawalReceipt} />;
	}

	const id = (name: string) => `${baseId}-${name}`;

	// Account lines when an owned order is selected; hand-typed rows otherwise. Every row goes
	// out as it stands: an unfinished one is for the customer to finish or remove, not for this
	// line to leave out.
	const itemsPayload =
		scope !== "selectedItems"
			? "[]"
			: selectedOrder
				? JSON.stringify(selectedLines(selection, selectedOrder.lines))
				: JSON.stringify(
						manualItems.map((item) => ({
							productName: item.productName,
							quantity: item.quantity,
							sku: item.sku.trim() || null,
						})),
					);

	// Problems of single rows, shown next to them after the first attempt and gone once corrected.
	// The server checks everything again.
	const lineProblems =
		scope === "selectedItems" && selectedOrder ? selectionProblems(selection, selectedOrder.lines) : {};
	const rowProblems = scope === "selectedItems" && !selectedOrder ? manualRowProblems(manualItems) : {};

	function checkRows(event: React.FormEvent<HTMLFormElement>): void {
		setRowsChecked(true);
		if (Object.keys(lineProblems).length === 0 && Object.keys(rowProblems).length === 0) return;
		event.preventDefault();
		const form = event.currentTarget;
		requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
	}

	return (
		<form
			ref={formRef}
			action={formAction}
			onSubmit={checkRows}
			// Enter in a text field must not give a legal notice. Only the button does.
			onKeyDown={(event) => {
				if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
			}}
			noValidate
			className="space-y-6"
		>
			<input type="hidden" name="submissionId" value={submissionId} />
			<input type="hidden" name="scope" value={scope} />
			<input type="hidden" name="items" value={itemsPayload} />
			{selectedOrder ? <input type="hidden" name="saleorOrderId" value={selectedOrder.id} /> : null}

			{/* Honeypot. Off-screen rather than display:none so a headless bot that skips
			    hidden fields still fills it; aria-hidden + tabIndex keep it away from
			    keyboard and screen-reader users. */}
			<div className="absolute left-[-9999px] h-0 w-0 overflow-hidden" aria-hidden="true">
				<label htmlFor={id("website")}>Nevypĺňajte</label>
				<input id={id("website")} name="website" type="text" tabIndex={-1} autoComplete="off" />
			</div>

			{/* One announcement for the whole form. Assertive, because the user has just
			    pressed a button and is waiting for the answer. */}
			<div aria-live="assertive" role="status" className="sr-only">
				{state.status === "invalid" ? "Formulár obsahuje chyby. Skontrolujte označené polia." : null}
				{state.status === "failed" ? "Odstúpenie sa nepodarilo odoslať." : null}
				{state.status === "blocked" ? "Odoslanie bolo dočasne zablokované." : null}
				{state.status === "orderProblem" ? ORDER_PROBLEM_TEXT[state.problem].title : null}
				{loadingOrder ? "Načítavam položky objednávky." : null}
				{state.status === "confirmationPending"
					? "Stav podania sa zatiaľ nepodarilo potvrdiť. Zopakujte overenie bez zmeny údajov."
					: null}
			</div>

			{state.status === "confirmationPending" ? (
				<div className="border-status-warning bg-status-warning-bg text-text-primary rounded-md border p-4 text-sm">
					<p className="font-semibold">Stav podania sa zatiaľ nepodarilo potvrdiť.</p>
					<p className="mt-1">
						Údaje nemeňte a odošlite formulár znova. Overíme rovnaké podanie; nové podanie nevytvoríme.
					</p>
				</div>
			) : null}

			{state.status === "orderProblem" ? (
				<div className="border-status-warning bg-status-warning-bg text-text-primary rounded-md border p-4 text-sm">
					<p className="font-semibold">{ORDER_PROBLEM_TEXT[state.problem].title}</p>
					<p className="mt-1">{ORDER_PROBLEM_TEXT[state.problem].body}</p>
					{selectedOrder ? (
						<button type="button" onClick={continueManually} className={`${buttonSecondary} mt-3`}>
							Pokračovať ručne
						</button>
					) : null}
				</div>
			) : null}

			{state.status === "failed" ? (
				<div className="border-status-danger bg-status-danger-bg text-text-primary rounded-md border p-4 text-sm">
					<p className="font-semibold">{FAILURE_TEXT[state.kind]?.title}</p>
					<p className="mt-1">{FAILURE_TEXT[state.kind]?.body}</p>
					<p className="mt-2">
						E-mail:{" "}
						<a className="underline" href={`mailto:${alternatives.email}`}>
							{alternatives.email}
						</a>
						{" · "}Pošta: {alternatives.postalAddress}
					</p>
				</div>
			) : null}

			{state.status === "blocked" ? (
				<div className="border-status-warning bg-status-warning-bg text-text-primary rounded-md border p-4 text-sm">
					<p className="font-semibold">Odoslanie je dočasne zablokované.</p>
					<p className="mt-1">
						Aby ste o svoje právo neprišli, pošlite odstúpenie e-mailom na{" "}
						<a className="underline" href={`mailto:${alternatives.email}`}>
							{alternatives.email}
						</a>{" "}
						alebo poštou na adresu {alternatives.postalAddress}. Môžete použiť aj{" "}
						<a className="underline" href={modelFormHref}>
							vzorový formulár
						</a>
						.
					</p>
				</div>
			) : null}

			<fieldset className="space-y-4">
				<legend className="text-text-primary text-base font-semibold">Vaše údaje</legend>

				<Field id={id("name")} label="Meno a priezvisko" required error={errors?.customerName}>
					{(describedBy, invalid) => (
						<input
							id={id("name")}
							name="customerName"
							data-field="customerName"
							type="text"
							autoComplete="name"
							value={name}
							onChange={(event) => setName(event.target.value)}
							aria-required="true"
							aria-invalid={invalid || undefined}
							aria-describedby={describedBy}
							className={`${inputBase} ${invalid ? invalidRing : ""}`}
						/>
					)}
				</Field>

				<Field
					id={id("email")}
					label="E-mail"
					required
					hint="Na túto adresu pošleme potvrdenie o prijatí odstúpenia."
					error={errors?.customerEmail}
				>
					{(describedBy, invalid) => (
						<input
							id={id("email")}
							name="customerEmail"
							data-field="customerEmail"
							type="email"
							autoComplete="email"
							value={email}
							onChange={(event) => setEmail(event.target.value)}
							aria-required="true"
							aria-invalid={invalid || undefined}
							aria-describedby={describedBy}
							className={`${inputBase} ${invalid ? invalidRing : ""}`}
						/>
					)}
				</Field>

				<Field
					id={id("phone")}
					label="Telefón"
					hint="Použijeme ho iba vtedy, ak potrebujeme rýchlo upresniť údaje k tomuto odstúpeniu. Odstúpenie môžete odoslať aj bez telefónu."
					error={errors?.customerPhone}
				>
					{(describedBy, invalid) => (
						<input
							id={id("phone")}
							name="customerPhone"
							data-field="customerPhone"
							type="tel"
							autoComplete="tel"
							inputMode="tel"
							value={phone}
							onChange={(event) => setPhone(event.target.value)}
							aria-invalid={invalid || undefined}
							aria-describedby={describedBy}
							className={`${inputBase} ${invalid ? invalidRing : ""}`}
						/>
					)}
				</Field>
			</fieldset>

			<fieldset className="space-y-4">
				<legend className="text-text-primary text-base font-semibold">
					Ktorej objednávky sa odstúpenie týka
				</legend>

				{entryOrder && choice === entryOrder.id ? (
					<div className="border-border-default bg-surface-card flex flex-wrap items-center justify-between gap-3 rounded-md border p-4 text-sm">
						<p>
							<strong className="text-text-primary">{formatOrderNumber(entryOrder.number)}</strong>
							<span className="text-text-secondary"> z {orderDate(entryOrder.createdAt)}</span>
						</p>
						<button
							type="button"
							onClick={() => {
								chooseOrder(NONE);
								if (choices.orders.length === 0) loadMoreOrders(null);
							}}
							className={buttonSecondary}
						>
							Zmeniť objednávku
						</button>
					</div>
				) : orders.length > 0 || entryOrder ? (
					<Field
						id={id("order")}
						label="Objednávka"
						required
						hint="Ak objednávku v zozname nevidíte, vyberte poslednú možnosť a opíšte ju ručne."
						error={
							orderUnavailable
								? "Položky objednávky sa nepodarilo načítať. Vyberte ju znova alebo ju opíšte ručne."
								: undefined
						}
					>
						{(describedBy, invalid) => (
							<div className="space-y-2">
								<select
									id={id("order")}
									data-field="orderNumber"
									value={choice}
									onChange={(event) => chooseOrder(event.target.value)}
									aria-describedby={describedBy}
									aria-invalid={invalid || undefined}
									className={inputBase}
								>
									<option value={NONE}>Vyberte objednávku</option>
									{entryOrder && !choices.orders.some((order) => order.id === entryOrder.id) ? (
										<option value={entryOrder.id}>
											{`${formatOrderNumber(entryOrder.number)} z ${orderDate(entryOrder.createdAt)}`}
										</option>
									) : null}
									{choices.orders.map((order) => (
										<option key={order.id} value={order.id}>
											{`${formatOrderNumber(order.number)} z ${orderDate(order.createdAt)}`}
										</option>
									))}
									<option value={MANUAL}>Moja objednávka tu nie je, opíšem ju ručne</option>
								</select>
								{choices.next && loadOrders ? (
									<button
										type="button"
										disabled={loadingOrder}
										onClick={() => loadMoreOrders(choices.next)}
										className={buttonSecondary}
									>
										Zobraziť staršie objednávky
									</button>
								) : null}
							</div>
						)}
					</Field>
				) : null}

				{selectedOrder ? <input type="hidden" name="orderNumber" value={orderNumber} /> : null}

				{manual ? (
					<Field
						id={id("orderNumber")}
						label="Číslo objednávky alebo iné označenie zmluvy"
						required
						hint="Nájdete ho v potvrdzovacom e-maile. Ak si ním nie ste istí, uveďte, čo viete. Oznámenie prijmeme aj tak."
						error={errors?.orderNumber}
					>
						{(describedBy, invalid) => (
							<input
								id={id("orderNumber")}
								name="orderNumber"
								data-field="orderNumber"
								type="text"
								autoComplete="off"
								value={manualOrderNumber}
								onChange={(event) => setManualOrderNumber(event.target.value)}
								aria-required="true"
								aria-invalid={invalid || undefined}
								aria-describedby={describedBy}
								className={`${inputBase} ${invalid ? invalidRing : ""}`}
							/>
						)}
					</Field>
				) : errors?.orderNumber && !selectedOrder ? (
					<p className="text-status-danger text-xs font-medium">Vyberte objednávku alebo ju opíšte ručne.</p>
				) : null}
			</fieldset>

			<fieldset className="space-y-3">
				<legend className="text-text-primary text-base font-semibold">Rozsah odstúpenia</legend>
				{errors?.scope ? <p className="text-status-danger text-xs font-medium">{errors.scope}</p> : null}

				<label className="flex items-start gap-3 text-sm">
					<input
						type="radio"
						name="scopeChoice"
						data-field="scope"
						value="wholeOrder"
						checked={scope === "wholeOrder"}
						onChange={() => setScope("wholeOrder")}
						className="mt-1"
					/>
					<span>Odstupujem od celej objednávky</span>
				</label>

				<label className="flex items-start gap-3 text-sm">
					<input
						type="radio"
						name="scopeChoice"
						value="selectedItems"
						checked={scope === "selectedItems"}
						onChange={() => setScope("selectedItems")}
						className="mt-1"
					/>
					<span>Odstupujem len od vybraných položiek</span>
				</label>

				{errors?.items ? <p className="text-status-danger text-xs font-medium">{errors.items}</p> : null}

				{scope === "selectedItems" && selectedOrder ? (
					<OrderLinePicker
						lines={selectedOrder.lines}
						selection={selection}
						problems={rowsChecked ? lineProblems : {}}
						onChange={setSelection}
					/>
				) : null}

				{/* Manual rows. Reachable without an account, because a partial withdrawal
				    is a right that does not depend on having one. */}
				{scope === "selectedItems" && manual ? (
					<ManualItemRows
						rows={manualItems}
						problems={rowsChecked ? rowProblems : {}}
						onChange={setManualItems}
						nextKey={() => `m${manualCounter.current++}`}
					/>
				) : null}
			</fieldset>

			<Field
				id={id("note")}
				label="Poznámka"
				hint="Napríklad doplňujúce informácie k objednávke. Dôvod odstúpenia uvádzať nemusíte."
				error={errors?.note}
			>
				{(describedBy, invalid) => (
					<textarea
						id={id("note")}
						name="note"
						data-field="note"
						rows={4}
						value={note}
						onChange={(event) => setNote(event.target.value)}
						aria-invalid={invalid || undefined}
						aria-describedby={describedBy}
						className={`${inputBase} ${invalid ? invalidRing : ""}`}
					/>
				)}
			</Field>

			<section
				aria-labelledby={id("pickup-heading")}
				className="border-border-default bg-surface-muted space-y-2 rounded-md border p-4 text-sm"
			>
				<h3 id={id("pickup-heading")} className="text-text-primary font-semibold">
					Ako nám tovar vrátite
				</h3>
				<p>
					Môžete použiť vlastného dopravcu alebo nás požiadať o ponuku na vyzdvihnutie. Cenu nami
					zabezpečovaného zvozu a navrhovaný termín vám pošleme vopred. Platený zvoz objednáme až po vašom
					výslovnom súhlase.
				</p>
				<p>
					Vrátenie vlastným dopravcom nepodlieha nášmu predchádzajúcemu schváleniu. Ak sme vám neponúkli
					vyzdvihnutie, tovar odošlite alebo odovzdajte najneskôr do 14 dní od odstúpenia.
				</p>
				<p>
					Priame náklady na spätnú prepravu pri odstúpení bez uvedenia dôvodu znášate vy, ak sme vás o tom
					riadne informovali pred nákupom.
				</p>
			</section>

			<section aria-labelledby={id("statement-heading")} className="space-y-2">
				<h3 id={id("statement-heading")} className="text-text-primary text-base font-semibold">
					Vaše oznámenie
				</h3>
				<p className="border-border-default bg-surface-primary text-text-primary rounded-md border p-4 text-sm font-medium">
					{customerStatement ?? "Znenie doplníme, keď vyberiete rozsah odstúpenia."}
				</p>
				<p className="text-text-tertiary text-xs">
					Odoslaním potvrdíte toto presné znenie. Uložíme ho bez prepisovania do potvrdenia.
				</p>
			</section>

			<SubmitButton retry={state.status === "confirmationPending"} />
		</form>
	);
}
