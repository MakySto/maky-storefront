"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { currentPurchase } from "@/lib/reviews/actions/ratings";
import { type Door } from "@/lib/reviews/actor";
import {
	type OwnReview,
	type Purchase,
	type ResponseSubmissions,
} from "@/lib/reviews/contract/types.generated";
import { filled } from "@/lib/reviews/copy";
import { failureText } from "@/lib/reviews/failure-text";
import { type Failure } from "@/lib/reviews/result";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";
import { buttonLook, noteLook, TEXT_BUTTON } from "./kit";
import { OwnRating, type OwnCopy } from "./own-rating";
import { RatingForm, type Line } from "./rating-form";

/** Where the customer wanted to start: the line from the e-mail or the detail of the order, or the shop. */
export interface DeskStart {
	readonly line: string | null;
	readonly stars: number | null;
}

export const SHOP = "shop";
const rateable = (line: Line) => Boolean(line.product.choice || line.part.choice);
const rated = (line: Line) => Boolean(line.product.existing || line.part.existing);

/**
 * One order, one of its products at a time. With more than one the customer chooses; the shop never guesses.
 * A line that was rated already opens as the rating that exists, not as a second empty form.
 */
export function RatingDesk({
	channel,
	door,
	initial,
	start,
	editable,
	hrefs,
	copy,
	reconnect,
}: {
	channel: string;
	door: Door;
	initial: Purchase;
	start: DeskStart;
	/** Whether a rating already given may be changed now. */
	editable: boolean;
	hrefs: {
		readonly upload: string;
		readonly home: string;
		readonly mine: string | null;
		readonly contact: string;
	};
	copy: OwnCopy;
	/** What to offer when the access has ended: a new link for a guest, the sign-in for an account. */
	reconnect: ReactNode;
}) {
	const { form, errors, sent: thanks } = copy;
	const [purchase, setPurchase] = useState(initial);
	const [picked, setPicked] = useState<string | null>(() => {
		if (start.line === SHOP && (initial.shop.choice || initial.shop.existing)) return SHOP;
		// A line this purchase does not have is a wrong link. The customer picks; the only line left is a guess too.
		if (start.line) return initial.lines.some(({ id }) => id === start.line) ? start.line : null;
		return initial.lines.length === 1 ? initial.lines[0]!.id : null;
	});
	const [sent, setSent] = useState<{ answer: ResponseSubmissions; help: boolean } | null>(null);
	const [ended, setEnded] = useState<Failure | null>(null);
	const [withdrawn, setWithdrawn] = useState(false);
	const heading = useRef<HTMLHeadingElement>(null);
	const moved = useRef(false);

	// The heading takes the keyboard after every step, never on the first view of the page.
	useEffect(() => {
		if (moved.current) heading.current?.focus();
		moved.current = true;
	}, [picked, sent]);

	const line = purchase.lines.find(({ id }) => id === picked) ?? null;

	async function reload() {
		const read = await currentPurchase(channel, door).catch(() => null);
		if (read?.ok) {
			setPurchase(read.value);
			setEnded(null);
		} else if (read && (read.code === "SESSION_ENDED" || read.code === "SIGNED_OUT")) setEnded(read);
	}

	function done(answer: ResponseSubmissions) {
		setWithdrawn(false);
		setSent({ answer, help: Boolean(answer.help) });
		setEnded(null);
		void reload();
	}

	const pick = (id: string | null) => {
		setWithdrawn(false);
		setSent(null);
		setPicked(id);
	};

	if (sent) {
		const { results } = sent.answer;
		const held = results.some(({ rating }) => rating === "held");
		const others = purchase.lines.some((each) => each.id !== picked && rateable(each));
		return (
			<div>
				<h1
					ref={heading}
					tabIndex={-1}
					className="text-text-primary text-2xl font-extrabold focus:outline-hidden"
				>
					{thanks.title}
				</h1>
				{!held && <p className="text-text-primary mt-2 text-lg">{thanks.counted}</p>}
				<ul className="divide-border-subtle border-border-subtle mt-5 divide-y border-y">
					{results.map((part) => (
						<li key={part.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm">
							<span className="text-text-primary w-28 font-semibold">{thanks.kind[part.kind]}</span>
							<span
								className={
									part.rating === "counted" ? "text-status-success font-medium" : "text-text-secondary"
								}
							>
								{thanks.state[part.rating]}
							</span>
							{part.text === "waiting" && <span className="text-text-secondary">{thanks.textWaiting}</span>}
						</li>
					))}
				</ul>
				{results.some(({ text }) => text === "waiting") && (
					<p className="text-text-secondary mt-4">{thanks.checking}</p>
				)}
				{results.some(({ photos }) => photos > 0) && (
					<p className="text-text-secondary mt-1">{thanks.checkingPhotos}</p>
				)}
				{sent.help && <p className={noteLook("info", "mt-4")}>{thanks.help}</p>}
				<div className="mt-6 flex flex-wrap gap-3">
					{others && (
						<button type="button" onClick={() => pick(null)} className={buttonLook("main")}>
							{thanks.next}
						</button>
					)}
					{hrefs.mine ? (
						<Link href={hrefs.mine} className={buttonLook("plain")}>
							{thanks.manage}
						</Link>
					) : (
						<button type="button" onClick={() => pick(picked)} className={buttonLook("plain")}>
							{thanks.manage}
						</button>
					)}
					<Link href={hrefs.home} className={buttonLook("plain")}>
						{thanks.home}
					</Link>
				</div>
			</div>
		);
	}

	const given = (review: OwnReview | null | undefined, title: string) => (review ? [{ review, title }] : []);
	const existing = picked
		? [
				...given(line?.product.existing, line?.name ?? ""),
				...given(line?.part.existing, [thanks.kind.part, line?.part.label].filter(Boolean).join(" ")),
				...given(purchase.shop.existing, copy.account.shop),
			]
		: [];
	const canWrite = line ? rateable(line) || Boolean(purchase.shop.choice) : Boolean(purchase.shop.choice);

	return (
		<div>
			<h1
				ref={heading}
				tabIndex={-1}
				className="text-text-primary text-2xl font-extrabold tracking-[-0.03em] text-balance focus:outline-hidden sm:text-3xl"
			>
				{!picked ? form.choose : existing.length && !canWrite ? thanks.manage : form.title}
			</h1>
			<p className="text-text-secondary mt-1.5 text-sm">
				{filled(form.order, { number: purchase.order.number })}
			</p>

			{!picked ? (
				<>
					<p className="text-text-secondary mt-3 max-w-[65ch]">{form.chooseHint}</p>
					<ul className="divide-border-subtle border-border-subtle mt-5 divide-y border-y">
						{purchase.lines.map((each) => (
							<li key={each.id} className="flex flex-wrap items-center gap-4 py-4 sm:flex-nowrap">
								<Goods line={each} returned={form.returned} />
								<div className="w-full sm:w-auto sm:shrink-0">
									{rateable(each) || rated(each) ? (
										<button
											type="button"
											onClick={() => pick(each.id)}
											className={buttonLook("plain", "w-full sm:w-auto")}
										>
											{rateable(each) && !each.product.existing
												? form.rate
												: editable
													? form.edit
													: form.show}
											<span className="sr-only">: {each.name}</span>
										</button>
									) : (
										<Reason line={each} words={form.cannot} />
									)}
								</div>
							</li>
						))}
					</ul>
					{(purchase.shop.choice || purchase.shop.existing) && (
						<button type="button" onClick={() => pick(SHOP)} className={`${TEXT_BUTTON} mt-3`}>
							{form.only}
						</button>
					)}
				</>
			) : (
				<div className="mt-5 space-y-6">
					{line && (
						<div className="border-border-subtle flex flex-wrap items-center gap-4 border-y py-4 sm:flex-nowrap">
							<Goods line={line} returned={form.returned} />
							{purchase.lines.length > 1 && (
								<button type="button" onClick={() => pick(null)} className={`${TEXT_BUTTON} shrink-0`}>
									{form.change}
								</button>
							)}
						</div>
					)}
					{line && !rateable(line) && !rated(line) && <Reason line={line} words={form.cannot} />}
					{withdrawn && (
						<p role="status" className={noteLook("good")}>
							{form.withdrawn}
						</p>
					)}
					{ended && (
						<div role="alert" className={noteLook("warn", "space-y-3")}>
							<p>{failureText(ended, errors)}</p>
							{reconnect}
						</div>
					)}
					{existing.map(({ review, title }) => (
						<OwnRating
							key={review.id}
							channel={channel}
							door={door}
							review={review}
							title={title}
							dictionary={line?.dictionary ?? null}
							photosOn={purchase.photos}
							editable={editable}
							uploadHref={hrefs.upload}
							copy={copy}
							onChanged={(gone) => {
								setWithdrawn(gone);
								// The rating leaves the page with the button that was pressed.
								if (gone) heading.current?.focus();
								void reload();
							}}
							onSession={setEnded}
						/>
					))}
					{canWrite && (
						<RatingForm
							key={picked}
							channel={channel}
							door={door}
							purchase={purchase}
							line={line}
							firstStars={line?.id === start.line ? start.stars : null}
							uploadHref={hrefs.upload}
							copy={copy}
							onPurchase={setPurchase}
							onSent={done}
							onSession={setEnded}
						/>
					)}
				</div>
			)}
		</div>
	);
}

function Goods({ line, returned }: { line: Line; returned: string }) {
	return (
		<div className="flex min-w-0 flex-1 items-center gap-4">
			{line.imageUrl && (
				<ResilientProductImage
					src={line.imageUrl}
					alt=""
					width={72}
					height={72}
					className="size-18 shrink-0 rounded-xs object-contain"
				/>
			)}
			<div className="min-w-0">
				<p className="text-text-primary font-semibold break-words">{line.name}</p>
				<p className="text-text-secondary text-sm break-words">
					{[
						line.variantName,
						line.quantity > 1 ? `${line.quantity} ×` : null,
						line.returned ? returned : null,
					]
						.filter(Boolean)
						.join(" · ")}
				</p>
			</div>
		</div>
	);
}

function Reason({ line, words }: { line: Line; words: Readonly<Record<string, string>> }) {
	const text = words[line.product.reason];
	return text ? <p className="text-text-secondary max-w-xs text-sm">{text}</p> : null;
}
