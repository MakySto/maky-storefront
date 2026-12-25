"use client";

import {
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
	type ComponentProps,
} from "react";
import {
	currentPurchase,
	submissionState,
	submitRatings,
	type PlacedEntry,
} from "@/lib/reviews/actions/ratings";
import { type Door } from "@/lib/reviews/actor";
import { type Purchase, type ResponseSubmissions } from "@/lib/reviews/contract/types.generated";
import { counted, filled } from "@/lib/reviews/copy";
import {
	contentOf,
	EMPTY_DRAFT,
	hasMore,
	lengthOf,
	LIMITS,
	needsReceipt,
	type Byline,
	type RatingDraft,
} from "@/lib/reviews/draft";
import { failureText } from "@/lib/reviews/failure-text";
import { type Failure, type Result } from "@/lib/reviews/result";
import { Stars } from "@/ui/components/product/star-rating";
import { cn } from "@/lib/utils";
import { Field } from "./field";
import { buttonLook, FIELD, noteLook, TEXT_BUTTON, TICK } from "./kit";
import { PhotoPicker } from "./photo-picker";
import { BylineFields, ReviewText, ShopAspects, ShortQuestions, type FormCopy } from "./rating-fields";
import { StarInput } from "./star-input";
import { useAttempt } from "./use-attempt";

export type Line = Purchase["lines"][number];
type Kind = "product" | "part" | "shop";
const KINDS = ["product", "part", "shop"] as const;

interface Saved {
	readonly drafts: Readonly<Record<Kind, RatingDraft>>;
	readonly byline: Byline;
	readonly help: { readonly wanted: boolean; readonly message: string };
	readonly received: boolean;
	readonly more: boolean;
	/** An attempt that got no answer. After a reload it is looked up before anything is sent again. */
	readonly uncertain: string | null;
}

const storageKey = (order: string, line: string | null) => `maky-rating:${order}:${line ?? "shop"}`;

function stored(key: string): Saved | null {
	try {
		return JSON.parse(sessionStorage.getItem(key) ?? "null") as Saved | null;
	} catch {
		return null;
	}
}

function store(key: string, saved: Saved | null): void {
	try {
		if (!saved) return sessionStorage.removeItem(key);
		const drafts = Object.fromEntries(
			Object.entries(saved.drafts).map(([kind, draft]) => [
				kind,
				// The small pictures are too big for the storage of a tab; their ids are enough to send them.
				{ ...draft, photos: draft.photos.map(({ id }) => ({ id, preview: null })) },
			]),
		);
		sessionStorage.setItem(key, JSON.stringify({ ...saved, drafts }));
	} catch {
		// A browser that keeps nothing. The form still works until the page is left.
	}
}

/** A roof-rack set is a "zostava": it has documented bars, or the questions of a roof rack. */
export const isSet = (line: Line): boolean =>
	Boolean(line.part.label) || Boolean(line.dictionary?.id.startsWith("roof-rack/"));

const never = () => () => {};

/**
 * The form with what this tab keeps of it. The server cannot read the tab, so a page that is loaded again is
 * drawn empty first, exactly as the server sent it, and the kept form takes its place right after. Reading the
 * tab in the first drawing made React throw away the page of the server (error 418).
 */
export function RatingForm(props: Omit<ComponentProps<typeof LineForm>, "saved" | "storage">) {
	const key = storageKey(props.purchase.order.id, props.line?.id ?? null);
	const inBrowser = useSyncExternalStore(
		never,
		() => true,
		() => false,
	);
	const saved = useMemo(() => (inBrowser ? stored(key) : null), [inBrowser, key]);
	return <LineForm key={saved ? "kept" : "new"} {...props} saved={saved} storage={inBrowser ? key : null} />;
}

/**
 * One line of one order: the product, its bars and the shop, three separate ratings in one form. Stars are
 * enough. Whatever happens on the way, nothing the customer wrote is lost: it waits in the tab, and an attempt
 * without an answer is looked up before anything is sent twice.
 */
function LineForm({
	channel,
	door,
	purchase,
	line,
	firstStars,
	uploadHref,
	copy,
	onPurchase,
	onSent,
	onSession,
	saved,
	storage,
}: {
	channel: string;
	door: Door;
	purchase: Purchase;
	/** `null`: only the shop is being rated. */
	line: Line | null;
	/** Chosen in the e-mail. Can be changed like any other. */
	firstStars: number | null;
	uploadHref: string;
	copy: FormCopy;
	/** The state of the order read again, with new choices. */
	onPurchase: (purchase: Purchase) => void;
	onSent: (sent: ResponseSubmissions) => void;
	/** The access ended. The page offers a new link or the sign-in; the form keeps its text. */
	onSession: (failure: Failure) => void;
	/** The unfinished form of this tab. */
	saved: Saved | null;
	/** Where the tab keeps it. `null` until we may write there: an empty form must not replace a kept one. */
	storage: string | null;
}) {
	const { form, errors, parts } = copy;
	const id = useId();
	const root = useRef<HTMLFormElement>(null);
	const attemptOf = useAttempt();
	const [state, setState] = useState<Saved>(
		() =>
			saved ?? {
				drafts: {
					product: { ...EMPTY_DRAFT, stars: line?.product.choice ? firstStars : null },
					part: EMPTY_DRAFT,
					shop: EMPTY_DRAFT,
				},
				byline: { signature: "", vehicle: line?.vehicle?.slice(0, LIMITS.vehicle) ?? "" },
				help: { wanted: false, message: "" },
				received: false,
				more: false,
				uncertain: null,
			},
	);
	const [aspects, setAspects] = useState(false);
	const [wrong, setWrong] = useState<Readonly<Record<string, string>>>({});
	const [failed, setFailed] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	/** The attempt that got no answer and could not be looked up either. */
	const uncertain = state.uncertain;

	useEffect(() => {
		if (storage) store(storage, state);
	}, [storage, state]);

	const open: Readonly<Record<Kind, string | null>> = {
		product: line?.product.choice ?? null,
		part: line?.part.choice ?? null,
		shop: purchase.shop.choice,
	};
	const set = line !== null && isSet(line);
	const patch = (change: Partial<Saved>) => setState((current) => ({ ...current, ...change }));
	const changeDraft = useCallback((kind: Kind, change: Partial<RatingDraft>) => {
		setState((current) => ({
			...current,
			drafts: { ...current.drafts, [kind]: { ...current.drafts[kind], ...change } },
		}));
		setWrong({});
	}, []);
	const changePhotos = (kind: Kind) => (change: (photos: RatingDraft["photos"]) => RatingDraft["photos"]) =>
		setState((current) => ({
			...current,
			drafts: {
				...current.drafts,
				[kind]: { ...current.drafts[kind], photos: change(current.drafts[kind].photos) },
			},
		}));

	/** What would be sent now, in the order of the page. Bars and shop without stars are not a rating. */
	const entries = useMemo(
		() =>
			KINDS.flatMap((kind) => {
				const choice = open[kind];
				// A name goes where there is something to sign. Stars alone need nobody's approval.
				const signed = kind === "product" ? state.more : Boolean(state.drafts[kind].text.trim());
				const content = contentOf(
					state.drafts[kind],
					signed ? state.byline : null,
					kind !== "shop" && state.more,
				);
				return choice && content ? [{ kind, entry: { choice, ...content } }] : [];
			}),
		// eslint-disable-next-line react-hooks/exhaustive-deps -- the three choices are what `open` is made of
		[open.product, open.part, open.shop, state],
	);
	const visible = entries.filter(({ kind }) => hasMore(state.drafts[kind]));
	/** The product has its rating already and nothing else is being rated: the page has no main action now. */
	const idle = !open.product && entries.length === 0;
	/** Goods still to be rated here; without them the question is about the order. */
	const goods = Boolean(open.product || open.part);
	const askReceived =
		!idle &&
		needsReceipt(
			KINDS.filter((kind) => open[kind]),
			line,
			purchase.lines,
		);

	function check(): Record<string, string> {
		const problems: Record<string, string> = {};
		const { product, part, shop } = state.drafts;
		if (open.part && !part.stars && part.text.trim()) problems.part = form.partNeedsStars;
		if (open.shop && !shop.stars && (shop.text.trim() || Object.values(shop.aspects).some(Boolean)))
			problems.shop = form.shopNeedsStars;
		if (open.product && !product.stars && hasMore(product)) problems.product = errors.required;
		for (const { kind } of entries)
			if (lengthOf(state.drafts[kind].text) > LIMITS.text) problems[`${kind}-text`] = errors.required;
		if (state.help.wanted && lengthOf(state.help.message) > LIMITS.help) problems.help = errors.required;
		if (!entries.length && !Object.keys(problems).length)
			problems[KINDS.find((kind) => open[kind])!] = form.pickOne;
		if (
			!state.received &&
			needsReceipt(
				entries.map(({ kind }) => kind),
				line,
				purchase.lines,
			)
		)
			problems.received = errors.required;
		return problems;
	}

	function goTo(part: string): void {
		requestAnimationFrame(
			() => root.current?.querySelector<HTMLElement>(`[data-part="${part}"] :is(input, textarea)`)?.focus(),
		);
	}

	function finish(sent: ResponseSubmissions) {
		if (storage) store(storage, null);
		onSent(sent);
	}

	/** Was that attempt stored? Until we know, nothing is sent again. */
	async function lookUp(attempt: string): Promise<"stored" | "not-stored" | "unknown"> {
		const found = await submissionState(channel, door, attempt).catch(() => null);
		if (found?.ok) {
			finish(found.value);
			return "stored";
		}
		if (found?.code === "NOT_FOUND") {
			patch({ uncertain: null });
			return "not-stored";
		}
		if (found && (found.code === "SESSION_ENDED" || found.code === "SIGNED_OUT")) onSession(found);
		return "unknown";
	}

	async function send(retried = false, fresh?: Purchase): Promise<void> {
		const problems = check();
		setWrong(problems);
		setFailed(null);
		const [first] = Object.keys(problems);
		if (first) return goTo(first);
		setPending(true);
		const target = fresh ?? purchase;
		const now = line && target.lines.find((each) => each.id === line.id);
		const choices: Readonly<Record<Kind, string | null>> = {
			product: now?.product.choice ?? null,
			part: now?.part.choice ?? null,
			shop: target.shop.choice,
		};
		const list: PlacedEntry[] = entries.flatMap(({ kind, entry }) => {
			const choice = choices[kind];
			return choice ? [{ ...entry, choice, kind }] : [];
		});
		const help = state.help.wanted ? { message: state.help.message } : null;
		// The choice is renewed while the page stays open, so it is not a part of what makes an attempt new.
		const attempt = attemptOf({
			entries: entries.map(({ kind, entry }) => ({ ...entry, choice: kind })),
			help,
			received: state.received,
		});
		const result: Result<ResponseSubmissions> | null = await submitRatings(channel, door, {
			attempt,
			entries: list,
			help,
			line: line?.id ?? null,
			received: state.received,
		}).catch(() => null);
		if (result?.ok) return finish(result.value);
		if (!result || result.code === "UNAVAILABLE") {
			patch({ uncertain: attempt });
			const found = await lookUp(attempt);
			setPending(false);
			if (found === "not-stored") setFailed(errors.again);
			return;
		}
		if (result.code === "SESSION_ENDED" || result.code === "SIGNED_OUT") {
			setPending(false);
			return onSession(result);
		}
		if (result.code === "CHOICE_NOT_ALLOWED" || result.code === "ALREADY_REVIEWED") {
			// The page was open for long, or the purchase was rated in another tab. Read the order again.
			const read = await currentPurchase(channel, door).catch(() => null);
			if (read?.ok) {
				onPurchase(read.value);
				if (result.code === "CHOICE_NOT_ALLOWED" && !retried) return send(true, read.value);
			}
		}
		setPending(false);
		if (result.code === "RECEIPT_NOT_CONFIRMED") {
			setWrong({ received: errors.required });
			return goTo("received");
		}
		const place = /^entries\[(\d+)\]\.(\w+)/.exec(result.field ?? "");
		const kind = place && entries[Number(place[1])]?.kind;
		if (result.code === "INVALID_REQUEST" && kind) {
			setWrong({ [kind]: errors.field });
			return goTo(kind);
		}
		setFailed(failureText(result, errors));
	}

	async function verify() {
		if (!uncertain) return;
		setPending(true);
		setFailed(null);
		const found = await lookUp(uncertain);
		setPending(false);
		if (found === "not-stored") setFailed(errors.again);
	}

	const vehicle = state.more ? state.byline.vehicle.trim() : "";
	const author = state.byline.signature.trim() || copy.list.anonymous;

	return (
		<form
			ref={root}
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				if (!pending && !uncertain) void send();
			}}
			className="space-y-8"
		>
			{line && open.product && (
				<div data-part="product" className="space-y-4">
					<StarInput
						name={`${id}-product`}
						legend={form.overall[set ? "set" : "product"]}
						value={state.drafts.product.stars}
						onChange={(stars) => changeDraft("product", { stars })}
						copy={copy}
						error={wrong.product}
					/>
					{!state.more ? (
						<div>
							<button type="button" onClick={() => patch({ more: true })} className={buttonLook("plain")}>
								{form.more}
							</button>
							<p className="text-text-secondary mt-1.5 text-sm">{form.moreHint}</p>
						</div>
					) : (
						<div className="space-y-6">
							{line.dictionary && (
								<ShortQuestions
									dictionary={line.dictionary}
									draft={state.drafts.product}
									onChange={(change) => changeDraft("product", change)}
									copy={copy}
								/>
							)}
							<ReviewText
								part="product"
								draft={state.drafts.product}
								onChange={(change) => changeDraft("product", change)}
								label={form.text}
								hint={form.textHint}
								copy={copy}
							/>
							{purchase.photos && (
								<PhotoPicker
									channel={channel}
									door={door}
									uploadHref={uploadHref}
									target={{ choice: open.product }}
									photos={state.drafts.product.photos}
									onChange={changePhotos("product")}
									copy={copy}
								/>
							)}
							<BylineFields
								byline={state.byline}
								onChange={(change) => patch({ byline: { ...state.byline, ...change } })}
								withVehicle
								copy={copy}
							/>
						</div>
					)}
				</div>
			)}

			{line && open.part && line.part.label && (
				<div data-part="part" className="border-border-subtle space-y-4 border-t pt-7">
					<StarInput
						name={`${id}-part`}
						legend={form.part}
						value={state.drafts.part.stars}
						onChange={(stars) => changeDraft("part", { stars })}
						copy={copy}
						error={wrong.part}
					/>
					<p className="text-text-secondary max-w-[65ch] text-sm">
						{filled(form.partHint, { label: line.part.label })} {form.partSame}
					</p>
					{(state.drafts.part.stars || state.drafts.part.text) && (
						<ReviewText
							part="part"
							draft={state.drafts.part}
							onChange={(change) => changeDraft("part", change)}
							label={form.partText}
							copy={copy}
						/>
					)}
				</div>
			)}

			{open.shop && (
				<div data-part="shop" className={line ? "border-border-subtle space-y-4 border-t pt-7" : "space-y-4"}>
					<StarInput
						name={`${id}-shop`}
						legend={form.shop}
						value={state.drafts.shop.stars}
						onChange={(stars) => changeDraft("shop", { stars })}
						copy={copy}
						error={wrong.shop}
					/>
					<p className="text-text-secondary max-w-[65ch] text-sm">{form.shopHint}</p>
					{(state.drafts.shop.stars || state.drafts.shop.text) && (
						<>
							{aspects || Object.values(state.drafts.shop.aspects).some(Boolean) ? (
								<ShopAspects
									name={`${id}-aspect`}
									draft={state.drafts.shop}
									onChange={(change) => changeDraft("shop", change)}
									copy={copy}
								/>
							) : (
								<button type="button" onClick={() => setAspects(true)} className={TEXT_BUTTON}>
									{form.aspects}
								</button>
							)}
							<ReviewText
								part="shop"
								draft={state.drafts.shop}
								onChange={(change) => changeDraft("shop", change)}
								label={form.shopText}
								copy={copy}
							/>
							{!(state.more && open.product) && state.drafts.shop.text.trim() && (
								<BylineFields
									byline={state.byline}
									onChange={(change) => patch({ byline: { ...state.byline, ...change } })}
									withVehicle={false}
									copy={copy}
								/>
							)}
						</>
					)}
				</div>
			)}

			<div className="border-border-subtle border-t pt-6">
				<label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
					<input
						type="checkbox"
						checked={state.help.wanted}
						onChange={(event) => patch({ help: { ...state.help, wanted: event.target.checked } })}
						className={cn(TICK, "mt-0.5")}
					/>
					<span className="text-sm">
						<span className="text-text-primary block font-semibold">{form.help}</span>
						<span className="text-text-secondary block">{form.helpHint}</span>
					</span>
				</label>
				{state.help.wanted && (
					<div data-part="help" className={noteLook("info", "mt-2")}>
						<Field
							id={`${id}-help`}
							label={form.helpText}
							error={
								lengthOf(state.help.message) > LIMITS.help
									? filled(errors.tooLong, { max: LIMITS.help })
									: undefined
							}
						>
							{(props) => (
								<textarea
									{...props}
									rows={3}
									value={state.help.message}
									onChange={(event) => patch({ help: { ...state.help, message: event.target.value } })}
									className={FIELD}
								/>
							)}
						</Field>
					</div>
				)}
			</div>

			{visible.length > 0 && (
				<section aria-labelledby={`${id}-preview`} className="border-border-default rounded-sm border p-5">
					<h3 id={`${id}-preview`} className="text-text-primary font-semibold">
						{form.previewTitle}
					</h3>
					<ul className="divide-border-subtle mt-3 divide-y">
						{visible.map(({ kind, entry }) => (
							<li key={kind} className="space-y-1 py-3 first:pt-0">
								<p className="flex flex-wrap items-center gap-x-2 text-sm">
									<Stars value={entry.stars} className="text-base" />
									<span className="sr-only">{filled(copy.stars.outOf, { value: entry.stars })}</span>
									<span className="font-semibold">{author}</span>
									<span className="text-text-secondary">
										{[kind === "part" ? parts.context : copy.sent.kind[kind], kind === "shop" ? "" : vehicle]
											.filter(Boolean)
											.join(" · ")}
									</span>
								</p>
								{entry.text && (
									<p className="text-text-primary break-words whitespace-pre-line">{entry.text}</p>
								)}
								{entry.photos && (
									<p className="text-text-secondary text-sm">
										{counted(form.previewPhotos, entry.photos.length, copy.locale)}
									</p>
								)}
							</li>
						))}
					</ul>
					<p className="text-text-secondary mt-2 text-sm">
						{form.previewHint} {form.check}
					</p>
				</section>
			)}

			{(askReceived || wrong.received) && (
				<div data-part="received">
					<label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
						<input
							type="checkbox"
							checked={state.received}
							aria-invalid={wrong.received ? true : undefined}
							aria-describedby={`${id}-received`}
							onChange={(event) => {
								patch({ received: event.target.checked });
								setWrong({});
							}}
							className={cn(TICK, "mt-0.5")}
						/>
						<span className="text-sm">
							<span className="text-text-primary block font-semibold">
								{goods ? form.received : form.receivedOrder}
							</span>
							<span id={`${id}-received`} className="text-text-secondary block">
								{form.receivedHint}
							</span>
						</span>
					</label>
					{wrong.received && <p className="text-status-danger text-sm font-medium">{wrong.received}</p>}
				</div>
			)}

			{failed && (
				<p role="alert" className={noteLook("bad")}>
					{failed}
				</p>
			)}
			{uncertain ? (
				<div role="alert" className={noteLook("warn", "space-y-3")}>
					<p>{form.uncertain}</p>
					<button
						type="button"
						disabled={pending}
						onClick={() => void verify()}
						className={buttonLook("plain")}
					>
						{pending ? form.sending : form.verify}
					</button>
				</div>
			) : (
				<button
					type="submit"
					disabled={pending}
					className={buttonLook(idle ? "plain" : "main", "min-h-12 w-full text-base sm:w-auto sm:px-8")}
				>
					{pending ? form.sending : entries.length > 1 ? form.sendMany : form.send}
				</button>
			)}
		</form>
	);
}
