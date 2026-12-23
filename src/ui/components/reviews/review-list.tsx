"use client";

import { useEffect, useId, useRef, useState } from "react";
import { type PublicReviews } from "@/lib/reviews/contract/types.generated";
import { counted, filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { ratingWords } from "@/lib/reviews/labels";
import { REVIEW_LIST_API } from "@/lib/reviews/routes";
import { cn } from "@/lib/utils";
import { Stars } from "@/ui/components/product/star-rating";
import { buttonLook, FIELD, TEXT_BUTTON } from "./kit";
import { ReviewEntry, type EntryCopy } from "./review-entry";

/**
 * The numbers and the posts of one subject. The first page came with the HTML; a filter, another order or more
 * posts are asked for here. The big number and the bars always speak about every vote: choosing "two stars"
 * changes the list and its count, never the mean.
 */

export type ListCopy = Pick<ReviewsCopy, "list" | "counts" | "stars" | "locale" | "shop"> & EntryCopy;

type Sort = keyof ReviewsCopy["list"]["sorts"];

interface View {
	readonly stars: number | null;
	readonly photos: boolean;
	readonly vehicle: string | null;
	readonly sort: Sort;
}

const EVERYTHING: View = { stars: null, photos: false, vehicle: null, sort: "newest" };
/** Below this many posts a filter only gets in the way. The bars filter anyway. */
const FILTERS_FROM = 4;

export function ReviewList({
	channel,
	subject,
	initial,
	copy,
	context,
	variantId,
	period,
	bigNumber = true,
}: {
	channel: string;
	subject: string;
	initial: PublicReviews;
	copy: ListCopy;
	/** What the posts are about: the set itself, its bars on any car, or the shop. */
	context: "own" | "part" | "shop";
	/** The variant on the page, so a rating of the same bars says whether it comes from another set. */
	variantId?: string;
	/** Only the shop: its older posts stand apart and count for nothing. */
	period?: "current" | "older";
	/** Off where the numbers of these posts are not a number of anything ("Staršie hodnotenia"). */
	bigNumber?: boolean;
}) {
	const [view, setView] = useState<View>(EVERYTHING);
	const [list, setList] = useState(initial);
	const [state, setState] = useState<"idle" | "loading" | "more" | "failed">("idle");
	const [again, setAgain] = useState<(() => void) | null>(null);
	const request = useRef<AbortController | null>(null);
	const listRef = useRef<HTMLUListElement>(null);
	const headingId = useId();

	useEffect(() => () => request.current?.abort(), []);

	async function load(next: View, cursor: string | null) {
		// The answer to the previous choice must not arrive over this one.
		request.current?.abort();
		const abort = new AbortController();
		request.current = abort;
		setState(cursor ? "more" : "loading");
		const query = new URLSearchParams({ channel, subject, sort: next.sort });
		if (next.stars) query.set("stars", String(next.stars));
		if (next.photos) query.set("photos", "1");
		if (next.vehicle) query.set("vehicle", next.vehicle);
		if (period) query.set("period", period);
		if (cursor) query.set("cursor", cursor);
		try {
			const response = await fetch(`${REVIEW_LIST_API}?${query}`, { signal: abort.signal });
			if (!response.ok) throw new Error(String(response.status));
			const page = (await response.json()) as PublicReviews;
			const shown = list.reviews.length;
			setList((current) => (cursor ? { ...page, reviews: [...current.reviews, ...page.reviews] } : page));
			setState("idle");
			if (cursor) {
				// The button that was pressed may be gone; the first new post is where the reader goes on.
				requestAnimationFrame(
					() =>
						listRef.current
							?.querySelectorAll<HTMLElement>(":scope > li")
							[shown]?.focus({ preventScroll: true }),
				);
			}
		} catch {
			if (abort.signal.aborted) return;
			setState("failed");
			setAgain(() => () => void load(next, cursor));
		}
	}

	function choose(change: Partial<View>) {
		const next = { ...view, ...change };
		setView(next);
		void load(next, null);
	}

	const { summary, vehicles, answers } = list;
	const votes = summary?.stars1to5 ?? [0, 0, 0, 0, 0];
	const words = ratingWords(votes, copy);
	const filtered = view.stars !== null || view.photos || view.vehicle !== null;
	const manyPosts = words.count >= FILTERS_FROM || (period === "older" && initial.total >= FILTERS_FROM);

	return (
		<div>
			{bigNumber && words.mean ? (
				<div className="border-border-subtle grid gap-x-10 gap-y-6 border-b pb-6 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]">
					<div className="flex items-center gap-4 sm:flex-col sm:items-start sm:gap-1">
						<span className="sr-only">{words.whole}</span>
						<span
							aria-hidden
							className="text-text-primary text-5xl leading-none font-bold tracking-[-0.05em] tabular-nums sm:text-6xl"
						>
							{words.mean}
						</span>
						<div aria-hidden className="sm:mt-1">
							<Stars value={words.exact} className="text-lg" />
							<p className="text-text-secondary mt-0.5 text-sm">
								{words.votes}
								{summary && summary.textReviewCount > 0 && (
									<> · {counted(copy.counts.texts, summary.textReviewCount, copy.locale)}</>
								)}
							</p>
						</div>
					</div>

					<ul aria-label={copy.list.breakdown} className="min-w-0">
						{[5, 4, 3, 2, 1].map((stars) => {
							const count = votes[stars - 1]!;
							const name = counted(copy.stars.names, stars, copy.locale);
							return (
								<li key={stars}>
									<button
										type="button"
										disabled={count === 0}
										aria-pressed={view.stars === stars}
										aria-label={`${filled(copy.list.only, { stars: name })}: ${counted(
											copy.counts.ratings,
											count,
											copy.locale,
										)}`}
										onClick={() => choose({ stars: view.stars === stars ? null : stars })}
										className={cn(
											"focus-visible:ring-ring grid min-h-11 w-full grid-cols-[2.25rem_minmax(0,1fr)_2.5rem] items-center gap-3 rounded-xs px-2 text-sm focus-visible:ring-2 focus-visible:outline-hidden sm:min-h-8",
											count > 0 && "hover:bg-surface-muted",
											view.stars === stars && "bg-surface-muted ring-border-strong ring-1",
										)}
									>
										<span className="text-text-secondary tabular-nums">
											{stars} <span className="text-status-success">★</span>
										</span>
										<span className="bg-surface-muted ring-border-subtle h-2 overflow-hidden rounded-full ring-1">
											<span
												className="bg-status-success block h-full rounded-full"
												style={{ width: `${(count / words.count) * 100}%` }}
											/>
										</span>
										<span className="text-text-secondary text-right tabular-nums">{count}</span>
									</button>
								</li>
							);
						})}
					</ul>

					{answers.length > 0 && <AnswerSummary answers={answers} copy={copy} />}
				</div>
			) : null}

			{manyPosts && (
				<div className="flex flex-wrap items-end gap-3 pt-5" role="group" aria-label={copy.list.filters}>
					{list.reviews.some(({ photos }) => photos.length > 0) || view.photos ? (
						<button
							type="button"
							aria-pressed={view.photos}
							onClick={() => choose({ photos: !view.photos })}
							className={buttonLook(
								"plain",
								cn("px-4 font-medium", view.photos && "border-brand text-brand ring-brand ring-1"),
							)}
						>
							{copy.list.withPhoto}
						</button>
					) : null}
					{(vehicles.length > 1 || view.vehicle) && (
						<Select
							label={copy.list.vehicle}
							value={view.vehicle ?? ""}
							onChange={(value) => choose({ vehicle: value || null })}
							options={[
								["", copy.list.everyVehicle],
								...vehicles.map(({ name, votes: count }) => [name, `${name} (${count})`] as const),
							]}
						/>
					)}
					<Select
						label={copy.list.sort}
						value={view.sort}
						onChange={(value) => choose({ sort: value as Sort })}
						options={Object.entries(copy.list.sorts)}
					/>
				</div>
			)}

			<p
				id={headingId}
				role="status"
				className={cn("text-text-secondary text-sm", filtered || state === "loading" ? "pt-4" : "sr-only")}
			>
				{state === "loading"
					? copy.list.loading
					: filtered
						? counted(copy.list.found, list.total, copy.locale)
						: null}
				{filtered && state !== "loading" && (
					<button
						type="button"
						onClick={() => choose({ stars: null, photos: false, vehicle: null })}
						className={cn(TEXT_BUTTON, "ml-3 min-h-0 py-1")}
					>
						{copy.list.clear}
					</button>
				)}
			</p>

			{list.reviews.length > 0 ? (
				<ul ref={listRef} className={cn("transition-opacity", state === "loading" && "opacity-50")}>
					{list.reviews.map((review) => (
						<li
							key={review.id}
							tabIndex={-1}
							className="border-border-subtle border-b py-6 last:border-b-0 focus:outline-hidden"
						>
							<ReviewEntry
								review={review}
								channel={channel}
								copy={copy}
								context={context}
								sameVariant={Boolean(variantId) && review.product?.variantId === variantId}
							/>
						</li>
					))}
				</ul>
			) : state !== "loading" ? (
				<p className="text-text-secondary pt-5 text-sm">
					{filtered ? copy.list.nothing : copy.list.starsOnly}
				</p>
			) : null}

			{state === "failed" ? (
				<p role="alert" className="text-text-secondary flex flex-wrap items-center gap-x-3 pt-3 text-sm">
					{copy.list.unavailable}
					<button type="button" onClick={() => again?.()} className={TEXT_BUTTON}>
						{copy.list.again}
					</button>
				</p>
			) : (
				list.next && (
					<button
						type="button"
						disabled={state !== "idle"}
						onClick={() => void load(view, list.next)}
						className={buttonLook("plain", "mt-2 w-full sm:w-auto")}
					>
						{state === "more" ? copy.list.loading : copy.list.more}
					</button>
				)
			)}
		</div>
	);
}

/** What customers answered to the short questions, each with its own number of answers. */
function AnswerSummary({ answers, copy }: { answers: PublicReviews["answers"]; copy: ListCopy }) {
	const known = answers.flatMap(({ dictionary, question, options, total }) => {
		const words = copy.dictionary[dictionary]?.[question];
		return words && total > 0 ? [{ key: `${dictionary}.${question}`, words, options, total }] : [];
	});
	if (!known.length) return null;
	return (
		<dl className="min-w-0 space-y-3 text-sm sm:col-span-2 lg:col-span-1">
			<div className="sr-only">{copy.list.answers}</div>
			{known.map(({ key, words, options, total }) => (
				<div key={key}>
					<dt className="text-text-primary font-medium">
						{words.short}{" "}
						<span className="text-text-secondary font-normal">
							({counted(copy.list.answered, total, copy.locale)})
						</span>
					</dt>
					<dd className="text-text-secondary mt-0.5">
						{options
							.filter(({ option, votes }) => votes > 0 && words.options[option])
							.map(({ option, votes }) => `${words.options[option]} ${votes}`)
							.join(" · ")}
					</dd>
				</div>
			))}
		</dl>
	);
}

function Select({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: string;
	options: readonly (readonly [value: string, text: string])[];
	onChange: (value: string) => void;
}) {
	return (
		<label className="text-text-secondary min-w-0 flex-1 text-sm sm:max-w-64">
			<span className="mb-1 block">{label}</span>
			<select value={value} onChange={(event) => onChange(event.target.value)} className={FIELD}>
				{options.map(([key, text]) => (
					<option key={key} value={key}>
						{text}
					</option>
				))}
			</select>
		</label>
	);
}
