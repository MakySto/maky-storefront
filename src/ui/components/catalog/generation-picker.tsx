"use client";

import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowRight, Car } from "lucide-react";
import { useId } from "react";

import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { VehiclePhoto } from "@/ui/components/catalog/vehicle-photo";
import { BODY_LABEL_KEYS } from "@/ui/components/vehicle/candidate-label";
import { ROOF_LABEL_KEY } from "@/ui/components/fitment/verdict-presentation";
import { ROOF_IMAGE } from "@/ui/components/vehicle/roof-question";
import {
	builtIn,
	generationTitle,
	yearsBuilt,
	type GenerationChoice,
} from "@/lib/catalog-content/generation-choice";
import { parseVehicleView, vehicleViewQuery } from "@/lib/fitment/vehicle-view";
import type { VehiclePicture } from "@/lib/vehicle-media/released";
import { cn } from "@/lib/utils";

type Props = {
	/** The model's name, said on every card with the generation's. */
	model: string;
	/** Newest first. */
	choices: readonly GenerationChoice[];
	/** The last year a generation still in production is asked about. */
	lastYear: number;
	/** By generation id. Once one card has a picture, every card keeps the same place for it. */
	pictures?: Readonly<Record<string, VehiclePicture>>;
};

/** Columns by the number of cards, where it is not two on a phone and three beside each other from there on. */
const COLUMNS: Record<number, string> = {
	1: "sm:grid-cols-2",
	2: "grid-cols-2",
	4: "grid-cols-2 md:grid-cols-4",
	5: "grid-cols-2 md:grid-cols-3 xl:grid-cols-5",
};

/**
 * The way from a model to its generation for somebody who knows their car's year and not its code: the year
 * first, then the generations built in it (owner, 2026-12-22, over a layout that began with the newest two).
 *
 * The year lives in the address (`?year=`), like on the generation's own page: it can be sent, and every card
 * hands it on together with the other answers, so the offer opens narrowed to it. A year two generations were
 * built in leaves both on the page. Which one it is stays the shopper's answer, never a guess.
 */
export function GenerationPicker(props: Props) {
	return <GenerationPickerView {...props} search={useSearchParams().toString()} />;
}

/** The picker for a given query string. With none it is what the prerendered page shows until the address is read. */
export function GenerationPickerView({
	model,
	choices,
	lastYear,
	pictures,
	search = "",
}: Props & { search?: string }) {
	const t = useTranslations("fitment");
	const headingId = useId();

	const asked = Object.fromEntries(new URLSearchParams(search));
	const year = /^\d{4}$/.test(asked.year ?? "") ? Number(asked.year) : null;
	const known = year !== null && year <= lastYear && choices.some((choice) => builtIn(choice, year));
	const chosenYear = known ? year : null;
	const shown = chosenYear === null ? choices : choices.filter((choice) => builtIn(choice, chosenYear));
	// One or two are set large, side by side: what tells them apart is what the page is about.
	const big = shown.length <= 2;
	// The drawing shows one roof: beside a generation sold for two it would say the wrong thing.
	const drawn = big && shown.every(({ roofs }) => roofs.length === 1);

	const chooseYear = (value: string) => {
		const next = new URLSearchParams(search);
		// A month belongs to the year it was answered for.
		next.delete("month");
		if (value) next.set("year", value);
		else next.delete("year");
		const query = next.toString();
		// The address only: nothing on the server depends on it here, and the select keeps the focus.
		window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : ""));
	};

	const axis = {
		from: Math.min(...choices.map(({ from }) => from)),
		to: Math.max(...choices.map(({ to }) => to ?? lastYear)),
	};
	return (
		<section aria-labelledby={headingId} className="mt-6 sm:mt-8">
			<h2
				id={headingId}
				className="text-text-primary text-xl leading-tight font-bold tracking-[-0.02em] sm:text-2xl"
			>
				{t("selector.chooseGeneration")}
			</h2>
			<p className="text-text-secondary mt-1 text-sm">{t("generationPicker.yearNote")}</p>

			<div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
				<label className="flex items-center gap-3">
					<span className="text-text-primary shrink-0 text-sm font-semibold">{t("selector.stepYear")}</span>
					<select
						value={chosenYear ?? ""}
						onChange={(event) => chooseYear(event.target.value)}
						className="border-border-strong bg-surface-card text-text-primary hover:border-brand focus-visible:border-brand focus-visible:ring-brand h-12 min-w-0 flex-1 rounded-md border pr-10 pl-4 text-base font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-hidden sm:w-44"
					>
						<option value="">{t("generationPicker.allYears")}</option>
						{yearsBuilt(choices, lastYear).map((option) => (
							<option key={option} value={option}>
								{option}
							</option>
						))}
					</select>
				</label>
				{/* In the page from the start, so a change of the year is announced and nothing moves for it. */}
				<p role="status" className="text-text-primary min-h-6 text-base font-semibold">
					{chosenYear !== null
						? t("generationPicker.inYear", { year: String(chosenYear), count: shown.length })
						: t("generationPicker.all", { count: choices.length })}
				</p>
			</div>

			<ul className={cn("mt-3 grid gap-3 sm:gap-4", COLUMNS[shown.length] ?? "grid-cols-2 md:grid-cols-3")}>
				{shown.map((choice) => {
					const other = big ? shown.find(({ id }) => id !== choice.id) : undefined;
					return (
						<li key={choice.id} className="min-w-0">
							<GenerationCard
								choice={choice}
								model={model}
								href={
									choice.href && choice.href + vehicleViewQuery(parseVehicleView(asked, choice, lastYear - 1))
								}
								big={big}
								alone={shown.length === 1}
								drawn={drawn}
								age={
									other && other.from !== choice.from
										? t(choice.from > other.from ? "selector.generationNewer" : "selector.generationOlder")
										: null
								}
								axis={axis}
								lastYear={lastYear}
								year={chosenYear}
								picture={pictures ? pictures[choice.id] ?? null : undefined}
							/>
						</li>
					);
				})}
			</ul>

			<p className="text-text-secondary mt-5 text-sm">
				{t("generationPicker.unsure")}{" "}
				<LinkWithChannel
					href="/kontakt"
					className="text-brand focus-visible:ring-ring -my-3 inline-block rounded-xs py-3 font-semibold underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden"
				>
					{t("selector.roofMissingContact")}
				</LinkWithChannel>
			</p>
		</section>
	);
}

/** One link, nothing pressable inside it. Everything it says is text; the pictures only illustrate it. */
function GenerationCard({
	choice,
	model,
	href,
	big,
	alone,
	drawn,
	age,
	axis,
	lastYear,
	year,
	picture,
}: {
	choice: GenerationChoice;
	model: string;
	href: string | null;
	big: boolean;
	/** The only card left, as wide as a phone. */
	alone: boolean;
	/** Without a picture, a wide screen shows the drawing of its roof. */
	drawn: boolean;
	age: string | null;
	axis: { from: number; to: number };
	lastYear: number;
	year: number | null;
	/** `undefined` when no card has a picture, `null` when only this one is without. */
	picture: VehiclePicture | null | undefined;
}) {
	const t = useTranslations("fitment");
	const { from, to, body, roofs, years } = choice;
	const facts = [body ? t(BODY_LABEL_KEYS[body]) : null, ...roofs.map((roof) => t(ROOF_LABEL_KEY[roof]))];

	// A generation without a page in this market still has to be seen, or its owner would take the older one for
	// theirs: its card leads to the people who can answer.
	const noSet = href !== null && year !== null && !years.includes(year);
	const phone = alone ? "100vw" : "50vw";
	// The drawing shows one roof: for a generation sold for two, or with none on record, a plain sign holds the place.
	const [onlyRoof] = roofs.length === 1 ? roofs : [];
	const standIn = onlyRoof ? (
		<Image
			src={ROOF_IMAGE[onlyRoof]}
			alt=""
			width={720}
			height={450}
			sizes={`(min-width: 768px) 320px, ${phone}`}
			className="h-full w-full object-cover"
		/>
	) : (
		<span className="text-text-tertiary flex h-full items-center justify-center">
			<Car className="size-10" strokeWidth={1.25} aria-hidden />
		</span>
	);

	return (
		<LinkWithChannel
			href={href ?? "/kontakt"}
			prefetch={false}
			className={cn(
				"group border-border-default bg-surface-card hover:border-brand focus-visible:ring-brand flex h-full flex-col overflow-hidden rounded-lg border transition-[border-color,box-shadow] hover:shadow-md focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
				big && "md:flex-row",
			)}
		>
			{picture !== undefined ? (
				<span
					className={cn(
						"bg-surface-muted block aspect-3/2 w-full shrink-0 overflow-hidden",
						big && "md:order-last md:aspect-auto md:w-[46%]",
					)}
				>
					{picture ? (
						<VehiclePhoto
							picture={picture}
							sizes={`(min-width: 768px) ${big ? "310px" : "33vw"}, ${phone}`}
							className="aspect-auto h-full rounded-none"
							fallback={standIn}
						/>
					) : (
						standIn
					)}
				</span>
			) : null}
			<span className={cn("flex min-w-0 flex-1 flex-col p-3.5", big && "sm:p-6")}>
				{age ? (
					<span className="bg-surface-accent text-brand-strong mb-2.5 self-start rounded-full px-2.5 py-1 text-xs leading-tight font-bold">
						{age}
					</span>
				) : null}
				<span
					className={cn(
						"text-category-heading leading-tight font-extrabold tracking-[-0.03em] tabular-nums",
						big
							? "text-[clamp(1.0625rem,5.6vw,1.375rem)] sm:text-4xl"
							: "text-[clamp(1.0625rem,5.1vw,1.25rem)]",
						to !== null && "whitespace-nowrap",
					)}
				>
					{to === null ? t("yearFromOnly", { from }) : t("yearRange", { from, to })}
				</span>
				<span
					className={cn("text-text-primary mt-0.5 font-semibold", big ? "text-base sm:text-lg" : "text-sm")}
				>
					{generationTitle(model, choice.name)}
				</span>
				<BuiltYears from={from} to={to ?? lastYear} axis={axis} year={year} />
				<span className="text-text-secondary flex flex-col text-sm leading-snug">
					{facts.map((fact) => (fact ? <span key={fact}>{fact}</span> : null))}
				</span>
				{noSet ? (
					<span className="text-text-primary mt-auto pt-3.5 text-sm leading-snug font-semibold">
						{t("generationPicker.noSet", { year: String(year) })}
					</span>
				) : (
					<span className="text-brand mt-auto pt-3.5 text-sm leading-snug font-bold">
						{t(href === null ? "selector.roofMissingContact" : "generationPicker.show")}
						<ArrowRight
							className="mb-0.5 ml-1.5 inline size-4 group-hover:translate-x-0.5 motion-safe:transition-transform"
							aria-hidden
						/>
					</span>
				)}
			</span>
			{picture === undefined && drawn && roofs[0] ? (
				<Image
					src={ROOF_IMAGE[roofs[0]]}
					alt=""
					width={720}
					height={450}
					sizes="(min-width: 1024px) 256px, 1px"
					className="mr-6 hidden h-auto w-[38%] max-w-64 self-center rounded-md object-contain lg:block"
				/>
			) : null}
		</LinkWithChannel>
	);
}

/** The years as a line on the model's own axis, the same on every card. Says nothing the text above it does not. */
function BuiltYears({
	from,
	to,
	axis,
	year,
}: {
	from: number;
	to: number;
	axis: { from: number; to: number };
	year: number | null;
}) {
	const length = axis.to - axis.from + 1;
	const at = (value: number) => `${(value / length) * 100}%`;
	return (
		<span aria-hidden className="bg-surface-muted relative my-3.5 block h-1.5 rounded-full">
			<span
				className="bg-brand absolute inset-y-0 rounded-full"
				style={{ left: at(from - axis.from), width: at(to - from + 1) }}
			/>
			{year !== null && from <= year && year <= to ? (
				<span
					className="border-surface-card bg-brand-strong absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
					style={{ left: at(year - axis.from + 0.5) }}
				/>
			) : null}
		</span>
	);
}
