"use client";

import { type RefObject, startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { type QuoteRequest } from "@/lib/contact/quote-request";
import { useQuoteRequest } from "./quote-request";
import {
	ArrowUpRight,
	BriefcaseBusiness,
	CheckCircle2,
	CreditCard,
	HelpCircle,
	MessageCircle,
	Package,
	RotateCcw,
	Send,
	ShieldAlert,
	ShoppingBag,
	Truck,
	UserRound,
} from "lucide-react";
import { marketHref, REVERSE_MAP } from "@/lib/channel-map";
import { CONTACT_TOPICS, type ContactTopic } from "@/lib/forms/contact-contract";
import { CONTACT_FIELD_LIMITS, showsOrder, validateContact, type ContactField } from "@/lib/contact/validate";
import { submitContactAction, type ContactFormState } from "@/app/[channel]/(main)/kontakt/actions";
import {
	Sheet,
	SheetCloseButton,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@/ui/components/ui/sheet";

const INITIAL: ContactFormState = { status: "idle" };
const icons = {
	productAdvice: ShoppingBag,
	orderStatus: Package,
	shipping: Truck,
	returns: RotateCcw,
	complaint: ShieldAlert,
	payment: CreditCard,
	account: UserRound,
	businessCooperation: BriefcaseBusiness,
	other: HelpCircle,
};
const inputClass =
	"border-border-default bg-surface-card text-text-primary focus-visible:ring-ring mt-1.5 min-h-11 w-full rounded-lg border px-3 py-2 text-base focus-visible:ring-2 focus-visible:outline-none aria-[invalid]:border-red-600";

type Context =
	| { kind: "product"; name: string; slug: string; variant: string | null; car: boolean }
	| { kind: "order"; order: string; email: string; name: string };

type ContactProps = { channel: string; context?: Context };

export function ContactForm(props: ContactProps) {
	if (props.context) return <ContactFields {...props} />;
	return <ContactPageForm channel={props.channel} />;
}

/** What stands in the fields a visitor can see. */
function wordsIn(form: HTMLFormElement): Record<string, string> {
	const words: Record<string, string> = {};
	for (const field of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
		"textarea, input:not([type=hidden], [type=radio]), input:checked",
	))
		if (field.name && field.value) words[field.name] = field.value;
	return words;
}

function ContactPageForm({ channel }: { channel: string }) {
	// The quote arrives in the fragment after hydration. Reinitialise only for a new quote.
	const quote = useQuoteRequest();
	const replacedRef = useRef<Record<string, string>>({});
	return (
		<ContactFields key={quote?.reference ?? ""} channel={channel} quote={quote} replacedRef={replacedRef} />
	);
}

function ContactFields({
	channel,
	context,
	quote,
	replacedRef,
}: ContactProps & {
	quote?: QuoteRequest | null;
	/** What the visitor wrote into the form that this one took over from when the quote arrived. */
	replacedRef?: RefObject<Record<string, string>>;
}) {
	const product = context?.kind === "product" ? context : undefined;
	// A quote is about one product, already named. Whoever wants something else gets the topics back.
	const [elsewhere, setElsewhere] = useState(false);
	const quoted = !elsewhere && quote ? quote : undefined;
	const account = context?.kind === "order" ? context : undefined;
	const t = useTranslations("contact");
	const footer = useTranslations("footer");
	const common = useTranslations("common");

	// Keep the draft and the idempotency key above the drawer. Neither closing
	// the drawer nor React's automatic form reset may change a retry. React puts
	// the text fields back from the draft but leaves the topic radios unchecked,
	// so the form below refuses the reset instead.
	const initial = {
		topic: (product || quote ? "productAdvice" : account ? "orderStatus" : "") as ContactTopic | "",
		message: quote ? t("quoteMessage", { product: quote.reference }) : "",
		name: account?.name ?? "",
		email: account?.email ?? "",
		phone: "",
		order: account?.order ?? "",
		product: "",
	};
	const [draft, setDraft] = useState(initial);
	const submission = useRef<string | null>(null);
	const [state, action, pending] = useActionState(
		async (previous: ContactFormState, data: FormData | null): Promise<ContactFormState> => {
			if (!data) return INITIAL;
			submission.current ??= crypto.randomUUID();
			data.set("submissionId", submission.current);
			try {
				return await submitContactAction(previous, data);
			} catch {
				return { status: "failed", kind: "unavailable" };
			}
		},
		INITIAL,
	);
	const askElsewhere = () => {
		setElsewhere(true);
		// The visitor's own words stay; only the sentence we wrote for them goes.
		setDraft({ ...draft, topic: "", message: draft.message === initial.message ? "" : draft.message });
	};
	const formRef = useRef<HTMLFormElement>(null);
	const statusRef = useRef<HTMLDivElement>(null);
	// On a slow line a visitor writes before this code has arrived. Those words are in the page and not in
	// the draft, and the first change of anything else would wipe them out.
	const quotes = Boolean(quote);
	useEffect(() => {
		const form = formRef.current;
		if (!form) return;
		const written = wordsIn(form);
		const replaced = replacedRef?.current;
		if (replacedRef) replacedRef.current = {};
		setDraft((now) => ({ ...now, ...written, ...replaced }));
		return () => {
			if (!replacedRef || quotes) return;
			const { topic: _given, ...words } = wordsIn(form);
			replacedRef.current = words;
		};
	}, [replacedRef, quotes]);
	const baseId = useId();
	const fieldId = (field: string) => `${baseId}-${field}`;
	const errorId = (field: string) => `${fieldId(field)}-error`;
	// Retire each server validation error as soon as the draft is corrected.
	const recheck = state.status === "invalid" ? validateContact(draft, REVERSE_MAP[channel]) : null;
	const errors = recheck && !recheck.ok ? recheck.errors : {};
	const conflict = state.status === "failed" && state.kind === "conflict";

	function restart() {
		submission.current = null;
		if (!conflict) setDraft(initial);
		startTransition(() => action(null));
	}

	useEffect(() => {
		if (state.status === "invalid") {
			formRef.current?.querySelector<HTMLElement>(`[name="${state.focus}"]`)?.focus();
		} else if (state.status !== "idle") {
			statusRef.current?.focus();
		}
	}, [state]);

	const problem =
		state.status === "failed"
			? t(state.kind)
			: state.status === "blocked"
				? t("blocked", { seconds: state.retryAfterSeconds })
				: state.status === "invalid" && Object.keys(errors).length > 0
					? t("fixErrors")
					: null;

	const error = (name: ContactField) =>
		errors[name] && (
			<p id={errorId(name)} className="mt-1 text-sm text-red-700">
				{t(`err.${errors[name]}`)}
			</p>
		);
	const accessibility = (name: ContactField) => ({
		"aria-invalid": errors[name] ? true : undefined,
		"aria-describedby": errors[name] ? errorId(name) : undefined,
	});

	const field = (
		name: "name" | "email" | "phone" | "order" | "product",
		type: "text" | "email" | "tel" = "text",
	) => (
		<div className="min-w-0">
			<label htmlFor={fieldId(name)} className="text-text-primary block text-sm font-medium">
				{t(name)}
			</label>
			<input
				id={fieldId(name)}
				name={name}
				type={type}
				required={name === "name" || name === "email"}
				maxLength={CONTACT_FIELD_LIMITS[name]}
				autoComplete={
					name === "name" ? "name" : name === "email" ? "email" : name === "phone" ? "tel" : "off"
				}
				{...accessibility(name)}
				value={draft[name]}
				onChange={(event) => setDraft({ ...draft, [name]: event.target.value })}
				className={inputClass}
			/>
			{error(name)}
		</div>
	);

	const body =
		state.status === "received" ? (
			<div
				ref={statusRef}
				tabIndex={-1}
				role="status"
				className="border-forest-200 bg-forest-50 text-forest-900 rounded-xl border p-5"
			>
				<CheckCircle2 className="mb-3 size-8" aria-hidden />
				<p className="font-semibold">{t("received")}</p>
				<p className="my-2 font-semibold tabular-nums">
					{t("reference", { number: state.acknowledgement.submissionNumber })}
				</p>
				{state.acknowledgement.duplicate && <p className="mb-2 text-sm">{t("alreadyReceived")}</p>}
				<p className="text-sm">{t("emailNote")}</p>
				<button
					type="button"
					className="mt-4 min-h-11 text-sm font-semibold underline underline-offset-4"
					onClick={restart}
				>
					{t("newMessage")}
				</button>
			</div>
		) : (
			<form
				ref={formRef}
				action={action}
				onReset={(event) => event.preventDefault()}
				aria-busy={pending}
				noValidate
			>
				<input type="hidden" name="channel" value={channel} />
				{problem && (
					<div
						ref={statusRef}
						tabIndex={-1}
						role="alert"
						className="mb-5 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800"
					>
						<p className="font-semibold">{t("errorTitle")}</p>
						<p className="mt-1">{problem}</p>
					</div>
				)}
				<fieldset disabled={pending} className="min-w-0 space-y-5">
					{product ? (
						<div className="bg-surface-muted rounded-xl p-4 text-sm font-semibold [overflow-wrap:anywhere]">
							{product.name}
							{product.variant && <p className="text-text-secondary mt-1 text-xs">{product.variant}</p>}
							<input type="hidden" name="topic" value="productAdvice" />
							<input type="hidden" name="product" value={product.slug} />
							<input type="hidden" name="variant" value={product.variant ?? ""} />
							{error("product")}
						</div>
					) : quoted ? (
						<div className="bg-surface-muted rounded-xl p-4 text-sm [overflow-wrap:anywhere]">
							<p className="text-text-primary font-semibold">
								{t("quoteFor", { product: quoted.reference })}
							</p>
							<button
								type="button"
								onClick={askElsewhere}
								className="text-brand mt-1 min-h-11 text-left font-medium underline underline-offset-4"
							>
								{t("somethingElse")}
							</button>
							<input type="hidden" name="topic" value="productAdvice" />
							<input type="hidden" name="product" value={quoted.slug ?? ""} />
							<input type="hidden" name="variant" value={quoted.code ?? ""} />
							{error("product")}
						</div>
					) : (
						<fieldset className="min-w-0">
							<legend className="text-text-primary mb-2 font-semibold">{t("topic")}</legend>
							<div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
								{CONTACT_TOPICS.map((topic) => {
									const Icon = icons[topic];
									return (
										<label key={topic} className="relative min-w-0 cursor-pointer">
											<input
												type="radio"
												name="topic"
												value={topic}
												required
												checked={draft.topic === topic}
												onChange={() => setDraft({ ...draft, topic })}
												className="peer sr-only"
												{...accessibility("topic")}
											/>
											<span className="border-border-default text-text-primary hover:border-brand peer-checked:bg-copper-50 peer-checked:text-brand peer-checked:border-brand peer-checked:ring-brand peer-focus-visible:outline-ring flex h-full min-h-14 items-center gap-2 rounded-lg border p-2 text-sm leading-tight font-medium peer-checked:ring-1 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 sm:p-3">
												<Icon className="text-brand size-[18px] shrink-0" aria-hidden />
												<span className="min-w-0 [overflow-wrap:anywhere]">{t(`topics.${topic}`)}</span>
											</span>
										</label>
									);
								})}
							</div>
							{error("topic")}
						</fieldset>
					)}
					{draft.topic === "productAdvice" && !product && !quoted && field("product")}
					{showsOrder(draft.topic) && field("order")}
					{(draft.topic === "returns" ||
						draft.topic === "shipping" ||
						draft.topic === "payment" ||
						draft.topic === "complaint") && (
						<a
							className="text-brand inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4"
							target="_blank"
							rel="noopener noreferrer"
							href={marketHref(
								channel,
								draft.topic === "returns"
									? "/odstupenie-od-zmluvy"
									: draft.topic === "complaint"
										? "/reklamacie-a-vratenie"
										: "/doprava-a-platba",
							)}
						>
							{draft.topic === "returns"
								? t("withdraw")
								: draft.topic === "complaint"
									? footer("returns")
									: footer("shippingInfo")}
							<ArrowUpRight aria-hidden className="size-4" />
						</a>
					)}
					<div>
						<div className="flex items-center justify-between gap-2">
							<label htmlFor={fieldId("message")} className="text-text-primary text-sm font-medium">
								{t("message")}
							</label>
							<span className="text-text-secondary text-xs tabular-nums">
								{draft.message.length} / {CONTACT_FIELD_LIMITS.message}
							</span>
						</div>
						{draft.topic === "productAdvice" && (product ?? quoted ?? { car: true }).car && (
							<p className="text-text-secondary mt-1 text-sm">{t("vehicleHint")}</p>
						)}
						<textarea
							id={fieldId("message")}
							name="message"
							required
							rows={5}
							value={draft.message}
							onChange={(event) => setDraft({ ...draft, message: event.target.value })}
							maxLength={CONTACT_FIELD_LIMITS.message}
							{...accessibility("message")}
							className={inputClass}
						/>
						{error("message")}
					</div>
					<div className="border-border-subtle grid gap-4 border-t pt-5 sm:grid-cols-2">
						<div className="sm:col-span-2">{field("name")}</div>
						{field("email", "email")}
						{field("phone", "tel")}
					</div>
					<div className="flex flex-col-reverse items-center justify-between gap-4 sm:flex-row">
						<a
							href={marketHref(channel, "/ochrana-osobnych-udajov")}
							target="_blank"
							rel="noopener noreferrer"
							className="text-text-secondary text-sm underline underline-offset-4"
						>
							{footer("privacyPolicy")}
						</a>
						<button
							type={conflict ? "button" : "submit"}
							onClick={conflict ? restart : undefined}
							disabled={pending}
							className="bg-action-primary text-action-primary-text hover:bg-action-primary-hover focus-visible:ring-ring inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-6 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-60 sm:w-auto"
						>
							<Send aria-hidden className="size-4" />
							{pending ? t("sending") : conflict ? t("newMessage") : t("send")}
						</button>
					</div>
				</fieldset>
			</form>
		);

	if (!context) return body;
	const title = product ? t("askProduct") : t("askOrder");
	return (
		<Sheet>
			<SheetTrigger className="text-brand border-border-default hover:border-brand focus-visible:ring-ring inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold focus-visible:ring-2">
				<MessageCircle className="size-4 shrink-0" aria-hidden />
				{title}
			</SheetTrigger>
			<SheetContent className="overflow-y-auto overscroll-contain px-4 pb-8 sm:max-w-xl sm:px-7">
				<SheetHeader className="bg-surface-card sticky top-0 z-10 justify-between py-4">
					<SheetTitle>{title}</SheetTitle>
					<SheetCloseButton label={common("close")} />
				</SheetHeader>
				<SheetDescription className="mb-5">{t("intro")}</SheetDescription>
				{body}
			</SheetContent>
		</Sheet>
	);
}
