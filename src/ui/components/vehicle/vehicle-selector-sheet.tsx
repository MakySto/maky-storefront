"use client";

/**
 * The one vehicle selector.
 *
 * Header, hero, garage and configurator all mount THIS component. Two selectors would
 * become two definitions of what a vehicle is, and the first time they disagreed the
 * shopper would get two different answers to "does this fit?" on the same visit.
 *
 * The tree is never shipped to the browser: each step is fetched from a server action,
 * so the bundle carries the interaction and the server keeps the data.
 *
 * Two rules the UI enforces on itself:
 *
 *   - Changing an earlier answer clears the later ones. A model left over from another
 *     make is not a stale label, it is a wrong car.
 *   - A qualifier is only asked when the generation genuinely varies in it, and it is
 *     NEVER pre-selected when it does. Guessing a roof type is how somebody ends up with
 *     feet that do not attach to their car.
 */

import {
	useCallback,
	useId,
	useRef,
	useState,
	useTransition,
	type KeyboardEvent,
	type ReactNode,
	type RefObject,
} from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
	CarFront,
	Check,
	ChevronLeft,
	ChevronRight,
	CircleDot,
	Loader2,
	Search,
	Warehouse,
} from "lucide-react";

import { Button } from "@/ui/components/ui/button";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetCloseButton } from "@/ui/components/ui/sheet";
import { cn } from "@/lib/utils";
import { foldText } from "@/lib/search/words";
import {
	type BodyType,
	type GlassRoof,
	type RoofHeight,
	type VehicleSelection,
} from "@/lib/fitment/contract";
import { loadSelectorStep } from "@/lib/fitment/selector-actions";
import { vehicleNameParts } from "@/lib/fitment/vehicle-name";
import { loadRoofGuidePath } from "@/lib/fitment/roof-guide-action";
import {
	type MonthAnswer,
	type RoofAnswer,
	type SelectorStep,
	type VariantAnswer,
} from "@/lib/fitment/selector-types";
import { BODY_LABEL_KEYS, candidateLabel } from "./candidate-label";
import { chooseVehicle } from "@/lib/garage/actions";
import { GARAGE_MAX_VEHICLES } from "@/lib/garage/limits";
import { viewForSelection } from "@/lib/fitment/vehicle-view";
import {
	searchWithoutPagination,
	vehicleConfirmDestination,
	vehiclePageDestination,
} from "@/lib/garage/confirm-destination";
import { loadVehiclePagePath } from "@/lib/catalog-content/vehicle-page-action";
import { REVERSE_MAP } from "@/lib/channel-map";
import { afterTyreSize } from "@/lib/tyre-size/after-size";
import type { VehiclePicture } from "@/lib/vehicle-media/released";
import { PhotoAuthorsLink } from "./photo-authors-link";
import { RoofQuestion } from "./roof-question";
import { TyreSizeTab, useTyreSelector } from "./tyre-size-tab";
import { VehicleThumb } from "./vehicle-thumb";

export type VehicleDraft = Draft;

/**
 * The window has two tabs because it answers two different questions with the same gesture: "which car is it?" (roof
 * racks, boxes, carriers) and "which tyres?" (snow chains and socks, which are chosen by tyre size and not by car).
 */
const TABS = ["vehicle", "tyres"] as const;
export type SelectorTab = (typeof TABS)[number];

export type Draft = {
	makeId?: string;
	makeName?: string;
	modelId?: string;
	modelName?: string;
	/** Asked BEFORE the generation. It is the fact the shopper actually has. */
	year?: number;
	/** Only ever set when the year landed in two generations and the shopper separated them. */
	generationId?: string;
	/**
	 * The roof answer, not a roof type. Going on without one ("Pokračovať bez typu strechy") is
	 * an answer, and it is not the single roof type we happen to stock for this car.
	 */
	roofAnswer?: RoofAnswer;
	/**
	 * Month of MANUFACTURE, asked only when a month-precise window boundary needs it.
	 * "Neviem" is an answer and is recorded as one, so the step reads as done and the
	 * outcome is NEEDS_DETAIL rather than a silent guess.
	 */
	monthAnswer?: MonthAnswer;
	bodyType?: BodyType;
	doors?: number;
	/**
	 * Whether the car has a glass roof / a high roof, asked only where the generation's sets differ in
	 * it. "Neviem" is an answer and is kept as one; neither value is ever assumed.
	 */
	glassRoofAnswer?: VariantAnswer<GlassRoof>;
	roofHeightAnswer?: VariantAnswer<RoofHeight>;
};

type Props = {
	/**
	 * The clickable element(s). Rendered inside SheetTrigger via asChild by the caller. Optional: a surface that opens
	 * the window from somewhere else (a buy button that asks for the tyre size) mounts it with no trigger of its own.
	 */
	children?: ReactNode;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/**
	 * The tab the window opens on. The vehicle, as it always has: a roof-rack surface asks for a car. A snow-chain
	 * surface asks for the tyres.
	 */
	initialTab?: SelectorTab;
	/**
	 * The element to give the focus back to when the window closes, for a surface with more than one way in. Left to
	 * itself Radix returns the focus to the LAST trigger that mounted, which is the wrong button when the window was
	 * opened by another trigger or by a button that is not one. The element is cleared once used; one that has left the
	 * page falls back to Radix's own choice.
	 */
	returnFocusRef?: RefObject<HTMLElement | null>;
	/**
	 * Where the questions start. The homepage and listing fields (`VehicleQuickSelect`) answer
	 * make, model and year in place and open this sheet only for what a car still needs —
	 * the generation when a year names two, the roof, the body, the doors, the month. Empty,
	 * the sheet starts at the make, as it always has.
	 */
	initialDraft?: Draft;
};

export function VehicleSelectorSheet({
	children,
	open,
	onOpenChange,
	initialDraft,
	initialTab,
	returnFocusRef,
}: Props) {
	const t = useTranslations("fitment");
	// Save failures come from the garage action, so they read from the garage namespace.
	const tg = useTranslations("garage");
	const tt = useTranslations("tyreSize");
	const tp = useTranslations("photoCredits");
	const locale = useLocale();
	const router = useRouter();
	const pathname = usePathname();
	const { channel } = useParams<{ channel?: string }>();
	const tabsId = useId();
	const [tab, setTab] = useState<SelectorTab>(initialTab ?? "vehicle");
	const [draft, setDraft] = useState<Draft>({});
	const [step, setStep] = useState<SelectorStep | null>(null);
	const [error, setError] = useState<string | null>(null);
	// Where the roof question's "detailed guide" link goes in this market, once asked for; `null` is "nowhere".
	const [roofGuidePath, setRoofGuidePath] = useState<string | null>(null);
	const roofGuideAsked = useRef(false);
	const [loading, startLoading] = useTransition();
	const [saving, startSaving] = useTransition();

	/**
	 * Every step change goes through here: set the draft, then ask the server what the
	 * next step contains.
	 *
	 * Deliberately NOT an effect. Fetching in an effect keyed on `draft` means setting
	 * state inside the effect body, which cascades renders — the repo's lint rule rejects
	 * it, and rightly: the fetch is a reaction to an EVENT (a click), not a
	 * synchronisation with an external system.
	 */
	const language = locale.split("-")[0];
	const applyDraft = useCallback(
		(next: Draft) => {
			setDraft(next);
			setError(null);
			startLoading(async () => {
				const result = await loadSelectorStep({
					makeId: next.makeId,
					modelId: next.modelId,
					year: next.year,
					generationId: next.generationId,
					// The names CFM states for this language (`displayNames`), falling back to `name`.
					language,
					market: channel && (REVERSE_MAP[channel] ?? channel),
				});
				setStep(result);
				// The guide link belongs to the roof question, so it is asked for when that question first
				// appears, and not awaited: the question does not wait for the CMS.
				if (result.qualifiers?.roofTypes && !roofGuideAsked.current) {
					roofGuideAsked.current = true;
					void loadRoofGuidePath(channel).then(setRoofGuidePath, () => undefined);
				}
			});
		},
		[language, channel],
	);

	/**
	 * After a tyre size was saved or forgotten. The size is a cookie, so every server-rendered surface that speaks of
	 * it (the product page's fit box, the header button) has to be rendered again. From the homepage a saved size leads
	 * to the snow-chain shelf narrowed to it, and on that shelf the old size's page position goes (`afterTyreSize`).
	 * Read at click time, like the car's, rather than through `useSearchParams`, which would put a Suspense requirement
	 * on a component the header mounts on every page.
	 */
	const finishTyres = (size: string | null) => {
		onOpenChange(false);
		const next = afterTyreSize({ pathname, channel, search: window.location.search, size });
		if (next.kind === "push") router.push(next.path);
		else if (next.kind === "replace") router.replace(next.path);
		else router.refresh();
	};
	const tyres = useTyreSelector({ onDone: finishTyres });

	// Each tab loads what it shows when it is first looked at after the window opens, not before: a window opened on
	// the tyres should not ask the server for the car makes, and one opened on the vehicle not for the tyre steps.
	// Switching back and forth keeps what the shopper has typed or chosen on either side.
	const vehicleStale = useRef(true);
	const tyresStale = useRef(true);
	const loadTab = (which: SelectorTab) => {
		if (which === "vehicle") {
			if (!vehicleStale.current) return;
			vehicleStale.current = false;
			applyDraft(initialDraft ?? {});
			return;
		}
		if (!tyresStale.current) return;
		tyresStale.current = false;
		tyres.open();
	};

	const handleOpenChange = (nextOpen: boolean) => {
		onOpenChange(nextOpen);
		if (!nextOpen) return;
		const start = initialTab ?? "vehicle";
		setTab(start);
		vehicleStale.current = true;
		tyresStale.current = true;
		loadTab(start);
	};

	const showTab = (next: SelectorTab) => {
		setTab(next);
		loadTab(next);
	};

	// Arrow keys move between the two tabs, as the tab pattern asks; focus follows the selection.
	const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const index = TABS.indexOf(tab);
		const next =
			event.key === "ArrowRight" || event.key === "ArrowLeft"
				? TABS[(index + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length]
				: event.key === "Home"
					? TABS[0]
					: event.key === "End"
						? TABS[TABS.length - 1]
						: undefined;
		if (!next) return;
		event.preventDefault();
		showTab(next);
		document.getElementById(`${tabsId}-${next}-tab`)?.focus();
	};

	// Clearing downstream answers is the whole point: a model left over from another
	// make is not a stale label, it is a wrong car.
	const pickMake = (id: string, name: string) => applyDraft({ makeId: id, makeName: name });
	const pickModel = (id: string, name: string) =>
		applyDraft({ makeId: draft.makeId, makeName: draft.makeName, modelId: id, modelName: name });

	// The year DOES change which options exist now — it is what decides the generation —
	// so it is a server step rather than local state.
	const pickYear = (year: number) =>
		applyDraft({
			makeId: draft.makeId,
			makeName: draft.makeName,
			modelId: draft.modelId,
			modelName: draft.modelName,
			year,
		});

	// Only reached when one year named two generations. The shopper answered a question
	// about the car ("estate or hatchback"), not about our internal codes.
	const pickGenerationCandidate = (id: string) => applyDraft({ ...draft, generationId: id });

	const goBack = () => {
		const d = draft;
		// Unwind in the order the questions were asked, newest first.
		if (
			d.roofAnswer !== undefined ||
			d.monthAnswer !== undefined ||
			d.glassRoofAnswer !== undefined ||
			d.roofHeightAnswer !== undefined
		) {
			setError(null);
			setDraft({
				...d,
				roofAnswer: undefined,
				monthAnswer: undefined,
				glassRoofAnswer: undefined,
				roofHeightAnswer: undefined,
			});
			return;
		}
		if (d.generationId) {
			applyDraft({ ...d, generationId: undefined });
			return;
		}
		if (d.year !== undefined) {
			applyDraft({
				makeId: d.makeId,
				makeName: d.makeName,
				modelId: d.modelId,
				modelName: d.modelName,
			});
			return;
		}
		if (d.modelId) {
			applyDraft({ makeId: d.makeId, makeName: d.makeName });
			return;
		}
		applyDraft({});
	};

	const qualifiers = step?.qualifiers ?? null;
	const generation = step?.generation ?? null;

	// The roof is confirmed EVERY time the dataset expresses one, including when it
	// expresses exactly one. Holding a single roof type says what we can offer; it says
	// nothing about what is on this car. This is the question that used to be skipped.
	const needsRoof = Boolean(qualifiers?.roofTypes) && draft.roofAnswer === undefined;
	const needsBody = Boolean(qualifiers?.bodyTypes) && draft.bodyType === undefined;
	const needsDoors = Boolean(qualifiers?.doors) && draft.doors === undefined;
	// Asked only where this generation's sets differ in it; any answer, "Neviem" included, settles the
	// step. A car that does not differ in this is asked nothing extra.
	const needsGlassRoof = Boolean(qualifiers?.glassRoof) && draft.glassRoofAnswer === undefined;
	const needsRoofHeight = Boolean(qualifiers?.roofHeight) && draft.roofHeightAnswer === undefined;
	// Asked only when a month-precise window boundary falls on this year. When every
	// window here is year-precise the month cannot move the answer, so there is no
	// question — and "I don't know" is a valid answer to the one we do ask.
	const needsMonth = Boolean(step?.monthDecides) && draft.monthAnswer === undefined;

	const canConfirm =
		Boolean(draft.makeId && draft.modelId && generation && draft.year !== undefined) &&
		!needsRoof &&
		!needsBody &&
		!needsDoors &&
		!needsGlassRoof &&
		!needsRoofHeight;

	const confirm = () => {
		if (!canConfirm || !generation) return;
		// Only a CONFIRMED roof becomes a roof type. Going on without one is a real answer
		// and it is not this one — carrying it through as the single roof we stock is
		// exactly the substitution this flow exists to prevent.
		// Leaving it unset makes the resolver say it cannot confirm, which is the truth.
		const roofType = draft.roofAnswer?.kind === "confirmed" ? draft.roofAnswer.roofType : undefined;
		const selection: VehicleSelection = {
			makeId: draft.makeId!,
			modelId: draft.modelId!,
			generationId: generation.id,
			year: draft.year!,
			...(roofType ? { roofType } : {}),
			// A value the generation itself settles is FILLED IN, not dropped. Dropping it
			// is what handed the resolver an unanswered qualifier and produced AMBIGUOUS.
			...(draft.bodyType ?? qualifiers?.resolved.bodyType
				? { bodyType: (draft.bodyType ?? qualifiers?.resolved.bodyType)! }
				: {}),
			...((draft.doors ?? qualifiers?.resolved.doors) !== undefined
				? { doors: (draft.doors ?? qualifiers?.resolved.doors)! }
				: {}),
			// Only a stated version travels. "Neviem" sends nothing: the resolver then cannot say which
			// version of a set is theirs, and the sets made for one version only are not offered.
			...(draft.glassRoofAnswer?.kind === "value" ? { glassRoof: draft.glassRoofAnswer.value } : {}),
			...(draft.roofHeightAnswer?.kind === "value" ? { roofHeight: draft.roofHeightAnswer.value } : {}),
			// Only a stated month travels. "Neviem" deliberately sends nothing, so the
			// window comparison stays unresolved and answers NEEDS_DETAIL.
			...(draft.monthAnswer?.kind === "month" ? { manufactureMonth: draft.monthAnswer.month } : {}),
		};
		startSaving(async () => {
			// USE, not save. Confirming a car is a shopping choice, not a request to keep
			// it — so it can never be refused for a full garage. Saving is its own button
			// on `/{market}/garage`.
			const result = await chooseVehicle(selection);
			if (result.ok) {
				setDraft({});
				onOpenChange(false);

				// The car's own page, with the year and the roof in the address: an address the
				// shopper can save and send, and the same listing the category's vehicle pages show.
				// Only from the places that are about "which sets are for my car", and only where
				// this market has such a page (`vehiclePageDestination`); otherwise as before.
				const ownPage = vehiclePageDestination(
					pathname,
					await loadVehiclePagePath(channel, selection.generationId),
					// Every answer the shopper gave travels in the address (doors, glass roof, body, month), so the
					// page lists the sets for this car and not for its other versions. Values the generation settles
					// itself are left out: the page settles them the same way (`settleView`).
					viewForSelection({ ...selection, doors: draft.doors, bodyType: draft.bodyType }),
				);
				if (ownPage) {
					router.push(ownPage);
					return;
				}

				// From the homepage, confirming used to close the sheet and do nothing
				// else — the hero asks for the car and the answer never arrives. Every
				// other surface already answers in place, and pushing a shopper off a
				// cart or a checkout because they picked a car would be worse than not
				// helping, so `vehicleConfirmDestination` navigates from the market root
				// and nowhere else.
				const destination = vehicleConfirmDestination(pathname);
				if (destination) {
					const friendly = channel ? REVERSE_MAP[channel] ?? channel : null;
					router.push(friendly ? `/${friendly}${destination}` : destination);
					return;
				}

				// Staying put, but a listing's pagination belonged to the OLD car's result
				// set. Read at click time rather than through `useSearchParams`, which
				// would put a Suspense requirement on a component the header mounts on
				// every page.
				const nextSearch = searchWithoutPagination(window.location.search);
				if (nextSearch !== null) {
					router.replace(`${pathname}${nextSearch}`);
					return;
				}

				// The active vehicle changes what several server-rendered surfaces say.
				router.refresh();
				return;
			}
			setError(errorMessageKey(result.error));
		});
	};

	function errorMessageKey(code: string): string {
		switch (code) {
			case "unknown-vehicle":
				return tg("errorUnknownVehicle");
			case "year-out-of-range":
				return tg("errorYear");
			case "invalid-qualifier":
				return tg("errorQualifier");
			case "limit-reached":
				return tg("limitReached", { max: GARAGE_MAX_VEHICLES });
			case "provider-unavailable":
				return tg("unavailable");
			case "garage-disabled":
				return tg("notConfigured");
			default:
				return tg("errorGeneric");
		}
	}

	return (
		<Sheet open={open} onOpenChange={handleOpenChange}>
			{children}
			<SheetContent
				side="right"
				// The title names it; there is no separate description, and saying so keeps Radix from warning about one.
				aria-describedby={undefined}
				onCloseAutoFocus={(event) => {
					if (!returnFocusRef) return;
					const opener = returnFocusRef.current;
					returnFocusRef.current = null;
					if (opener?.isConnected) {
						event.preventDefault();
						opener.focus();
					}
				}}
				className="bg-surface-card flex w-full flex-col gap-0 border-0 p-0 sm:max-w-md"
			>
				<SheetHeader className="shrink-0 justify-between gap-2 px-4 py-3 sm:px-5 sm:py-4">
					<SheetTitle className="text-text-primary before:bg-brand flex items-center gap-3 text-xl leading-tight font-extrabold tracking-[-0.025em] before:h-0.5 before:w-6 before:shrink-0">
						{tt("selectorTitle")}
					</SheetTitle>
					<SheetCloseButton className="bg-surface-primary hover:bg-surface-muted grid size-11 shrink-0 place-items-center rounded-sm opacity-100" />
				</SheetHeader>

				<div
					role="tablist"
					aria-label={tt("tabsLabel")}
					onKeyDown={onTabKeyDown}
					className="bg-surface-muted border-border-default mx-4 mb-1 flex shrink-0 gap-1 rounded-md border p-1 sm:mx-5"
				>
					{TABS.map((id) => (
						<button
							key={id}
							type="button"
							role="tab"
							id={`${tabsId}-${id}-tab`}
							aria-selected={tab === id}
							aria-controls={`${tabsId}-${id}-panel`}
							tabIndex={tab === id ? 0 : -1}
							onClick={() => showTab(id)}
							className={cn(
								"focus-visible:ring-ring flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-sm px-1 py-2 text-sm leading-tight font-semibold [overflow-wrap:anywhere] transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
								tab === id
									? "bg-surface-card text-brand shadow-xs"
									: "text-text-secondary hover:text-text-primary",
							)}
						>
							{id === "vehicle" ? (
								<CarFront className="size-[1.125rem] shrink-0" aria-hidden />
							) : (
								<CircleDot className="size-[1.125rem] shrink-0" aria-hidden />
							)}
							{id === "vehicle" ? tt("tabVehicle") : tt("tabTyres")}
						</button>
					))}
				</div>

				{tab === "vehicle" ? (
					<div
						role="tabpanel"
						id={`${tabsId}-vehicle-panel`}
						aria-labelledby={`${tabsId}-vehicle-tab`}
						className="flex min-h-0 flex-1 flex-col"
					>
						{step?.isFixture && (
							<p className="bg-fitment-unconfirmed-bg text-fitment-unconfirmed mx-4 mt-2 rounded-sm px-3 py-2 text-xs sm:mx-5">
								{t("demoNotice")}
							</p>
						)}

						<div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
							{loading && !step && (
								<p className="text-text-tertiary flex items-center gap-2 text-sm">
									<Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
									{t("selector.loading")}
								</p>
							)}

							{step?.unavailable && (
								<p className="bg-fitment-unconfirmed-bg text-fitment-unconfirmed rounded-md border border-current/20 px-3 py-2 text-sm">
									{t("selector.unavailable")}
								</p>
							)}

							{step && !step.unavailable && (
								<div className="space-y-4">
									<Breadcrumb
										draft={draft}
										generationName={generation?.name ?? null}
										picture={generation ? step.pictures?.[generation.id] ?? null : null}
										onBack={goBack}
										backLabel={t("selector.back")}
									/>

									{/* `draft` changes at the click, `step` only when the server has answered. In between the
									    lists below would read the previous step's data and say "no options" for a make that
									    has plenty, so nothing of this step is drawn until its answer is in. */}
									{loading ? (
										<p role="status" className="text-text-tertiary flex items-center gap-2 text-sm">
											<Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
											{t("selector.loading")}
										</p>
									) : (
										<>
											{!draft.makeId && (
												<OptionList
													legend={t("selector.chooseMake")}
													searchable
													options={step.makes.map((m) => ({ key: m.id, label: m.name }))}
													onPick={(key, label) => pickMake(key, label)}
													emptyLabel={t("selector.emptyStep")}
												/>
											)}

											{draft.makeId && !draft.modelId && (
												<OptionList
													legend={t("selector.chooseModel")}
													searchable
													options={(step.models ?? []).map((m) => ({
														key: m.id,
														label: m.name,
														picture: step.pictures?.[m.id],
													}))}
													onPick={(key, label) => pickModel(key, label)}
													emptyLabel={t("selector.emptyStep")}
												/>
											)}

											{/* Year of MANUFACTURE, before any generation. It is the fact the
								    shopper can read off their registration document; "B9" is not. */}
											{draft.modelId && draft.year === undefined && (
												<OptionList
													legend={t("selector.chooseYear")}
													advances
													hint={t("selector.yearHelp")}
													options={(step.years ?? []).map((y) => ({ key: String(y), label: String(y) }))}
													onPick={(key) => pickYear(Number(key))}
													emptyLabel={t("selector.emptyStep")}
													columns
												/>
											)}

											{/* Only when one year genuinely names two generations. The question
								    is answerable by looking at the car, never a bare internal code. */}
											{step.generationCandidates && (
												<OptionList
													legend={t("selector.chooseVariant")}
													advances
													hint={t("selector.variantHelp")}
													options={step.generationCandidates.map((g) => ({
														key: g.id,
														label: candidateLabel(g, t, step.generationCandidates ?? []),
														picture: step.pictures?.[g.id],
													}))}
													// The two look different, and that is how the owner tells them apart.
													largePictures
													onPick={(key) => pickGenerationCandidate(key)}
													emptyLabel={t("selector.emptyStep")}
												/>
											)}

											{/* Said before the car is confirmed, not after: this year has no set of ours. The car can still be saved. */}
											{generation && qualifiers?.noSetForYear && draft.year !== undefined && (
												<p
													role="status"
													className="bg-status-info-bg text-status-info border-status-info-border rounded-md border px-3 py-2 text-sm"
												>
													{t("selector.yearNoSet", { year: draft.year })}{" "}
													<LinkWithChannel
														href="/kontakt"
														onClick={() => onOpenChange(false)}
														className="focus-visible:ring-ring rounded-xs font-medium text-inherit underline underline-offset-2 focus-visible:ring-2 focus-visible:outline-hidden"
													>
														{t("selector.roofMissingContact")}
													</LinkWithChannel>
												</p>
											)}

											{generation && qualifiers?.roofTypes && (
												<RoofQuestion
													roofTypes={qualifiers.roofTypes}
													answer={draft.roofAnswer}
													onAnswer={(answer) => setDraft((d) => ({ ...d, roofAnswer: answer }))}
													guidePath={roofGuidePath}
													onLeave={() => onOpenChange(false)}
													t={t}
												/>
											)}

											{generation && qualifiers?.glassRoof && (
												<VariantQuestion
													legend={t("selector.glassRoofLegend")}
													help={t("selector.glassRoofHelp")}
													yes={{ value: "with", label: t("selector.glassRoofYes") }}
													no={{ value: "without", label: t("selector.glassRoofNo") }}
													answer={draft.glassRoofAnswer}
													onAnswer={(answer) => setDraft((d) => ({ ...d, glassRoofAnswer: answer }))}
													unsureLabel={t("selector.variantUnsure")}
													unsureHelp={t("selector.variantUnsureHelp")}
												/>
											)}

											{generation && qualifiers?.roofHeight && (
												<VariantQuestion
													legend={t("selector.roofHeightLegend")}
													help={t("selector.roofHeightHelp")}
													yes={{ value: "high", label: t("selector.roofHeightYes") }}
													no={{ value: "standard", label: t("selector.roofHeightNo") }}
													answer={draft.roofHeightAnswer}
													onAnswer={(answer) => setDraft((d) => ({ ...d, roofHeightAnswer: answer }))}
													unsureLabel={t("selector.variantUnsure")}
													unsureHelp={t("selector.variantUnsureHelp")}
												/>
											)}

											{generation && qualifiers?.bodyTypes && (
												<OptionList
													legend={t("selector.chooseBodyType")}
													selected={draft.bodyType}
													options={qualifiers.bodyTypes.map((b) => ({
														key: b,
														label: t(BODY_LABEL_KEYS[b]),
													}))}
													onPick={(key) => setDraft((d) => ({ ...d, bodyType: key as BodyType }))}
													emptyLabel={t("selector.emptyStep")}
												/>
											)}

											{generation && qualifiers?.doors && (
												<OptionList
													legend={t("selector.chooseDoors")}
													selected={draft.doors === undefined ? undefined : String(draft.doors)}
													options={qualifiers.doors.map((d) => ({ key: String(d), label: String(d) }))}
													onPick={(key) => setDraft((d) => ({ ...d, doors: Number(key) }))}
													emptyLabel={t("selector.emptyStep")}
													columns
												/>
											)}

											{/* Asked only when it decides something, and answerable with "I don't
								    know" — which yields NEEDS_DETAIL, not a guess in either direction. */}
											{generation && needsMonth && (
												<OptionList
													legend={t("selector.chooseMonth")}
													hint={t("selector.monthHelp")}
													selected={
														draft.monthAnswer === undefined
															? undefined
															: draft.monthAnswer.kind === "unknown"
																? "unknown"
																: String(draft.monthAnswer.month)
													}
													options={[
														...monthOptions(locale),
														{ key: "unknown", label: t("selector.monthUnknown") },
													]}
													onPick={(key) =>
														setDraft((d) => ({
															...d,
															monthAnswer:
																key === "unknown"
																	? { kind: "unknown" }
																	: { kind: "month", month: Number(key) },
														}))
													}
													emptyLabel={t("selector.emptyStep")}
													columns
												/>
											)}

											{Object.values(step.pictures ?? {}).some(({ credited }) => credited) && (
												<PhotoAuthorsLink
													href="/autori-fotiek"
													label={tp("title")}
													onClick={() => onOpenChange(false)}
												/>
											)}
										</>
									)}
								</div>
							)}

							{error && (
								<p
									role="alert"
									className="bg-status-danger-bg text-status-danger border-status-danger-border mt-4 rounded-md border px-3 py-2 text-sm"
								>
									{error}
								</p>
							)}
						</div>

						<div className="border-border-subtle shrink-0 border-t px-4 pt-3 pb-[max(0.25rem,env(safe-area-inset-bottom))] sm:px-5">
							<Button
								type="button"
								onClick={confirm}
								disabled={!canConfirm || saving}
								// Brand action colour, not the purchase CTA and not the compatibility
								// green: confirming a vehicle is neither a purchase nor a fit claim.
								className="bg-action-primary text-action-primary-text hover:bg-action-primary-hover disabled:bg-surface-muted disabled:text-text-secondary h-auto min-h-12 w-full rounded-sm text-base leading-tight font-semibold whitespace-normal disabled:opacity-100"
							>
								{saving ? (
									<Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
								) : (
									<Check className="h-4 w-4" aria-hidden="true" />
								)}
								{t("selector.confirm")}
							</Button>
							{/*
							 * The only way into the garage from anywhere but the configurator page.
							 *
							 * `/{market}/garage` has always worked and every car on it has a working
							 * delete button, but nothing outside `VehicleSummary` — which renders on
							 * `/{market}/konfigurator` only — ever linked to it. So a shopper who
							 * filled the three slots was told to "remove some first" by a message
							 * that offered no way to do it, and the owner of the shop could not find
							 * the page either. The header opens this sheet, so one link here makes
							 * the garage reachable from the header as well.
							 */}
							<LinkWithChannel
								href="/garage"
								onClick={() => onOpenChange(false)}
								className="text-brand hover:text-brand-strong focus-visible:ring-ring flex min-h-11 items-center justify-center gap-2 rounded-sm text-sm font-semibold focus-visible:ring-2 focus-visible:outline-hidden"
							>
								<Warehouse aria-hidden className="size-4" />
								{t("myGarage")}
							</LinkWithChannel>
						</div>
					</div>
				) : (
					<div
						role="tabpanel"
						id={`${tabsId}-tyres-panel`}
						aria-labelledby={`${tabsId}-tyres-tab`}
						className="flex min-h-0 flex-1 flex-col"
					>
						<TyreSizeTab selector={tyres} />
					</div>
				)}
			</SheetContent>
		</Sheet>
	);
}

/**
 * Month names from the platform, not from the message files.
 *
 * Twelve names in twelve locales would be 144 strings to translate, review and keep in
 * parity, all of which `Intl` already knows and gets right — including the genitive forms
 * Slavic locales use in dates. The only translated string here is "I don't know".
 */
function monthOptions(locale: string): { key: string; label: string }[] {
	const format = new Intl.DateTimeFormat(locale, { month: "long" });
	return Array.from({ length: 12 }, (_, i) => ({
		key: String(i + 1),
		label: format.format(new Date(Date.UTC(2001, i, 1))),
	}));
}

/**
 * A yes / no / "I do not know" question about a version of the car the shopper can see for themselves:
 * a glass roof, a high van roof. Both values and "Neviem" are equal buttons and none is preselected:
 * a default here is a set sold for a car it was not made for.
 */
function VariantQuestion<T extends GlassRoof | RoofHeight>({
	legend,
	help,
	yes,
	no,
	answer,
	onAnswer,
	unsureLabel,
	unsureHelp,
}: {
	legend: string;
	help: string;
	yes: { value: T; label: string };
	no: { value: T; label: string };
	answer: VariantAnswer<T> | undefined;
	onAnswer: (answer: VariantAnswer<T>) => void;
	unsureLabel: string;
	unsureHelp: string;
}) {
	const selected = answer === undefined ? undefined : answer.kind === "value" ? answer.value : "unsure";
	return (
		<fieldset>
			<legend className="text-text-primary mb-1 text-lg leading-snug font-bold tracking-[-0.02em]">
				{legend}
			</legend>
			<p className="text-text-secondary mb-3 text-sm">{help}</p>
			<div className="flex flex-col gap-2">
				{[yes, no].map((option) => (
					<RoofChoice
						key={option.value}
						label={option.label}
						active={selected === option.value}
						onClick={() => onAnswer({ kind: "value", value: option.value })}
					/>
				))}
				<RoofChoice
					label={unsureLabel}
					active={selected === "unsure"}
					onClick={() => onAnswer({ kind: "unsure" })}
				/>
			</div>
			{answer?.kind === "unsure" && (
				<p
					role="status"
					className="bg-fitment-unconfirmed-bg text-fitment-unconfirmed mt-2 rounded-md px-3 py-2 text-sm"
				>
					{unsureHelp}
				</p>
			)}
		</fieldset>
	);
}

function RoofChoice({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
	return (
		<button
			type="button"
			aria-pressed={active}
			onClick={onClick}
			className={cn(
				"border-border-default text-text-primary hover:bg-surface-primary focus-visible:ring-ring flex min-h-12 items-center justify-between gap-2 rounded-sm border px-3 py-2 text-left text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
				active && "border-brand text-brand bg-surface-primary font-semibold",
			)}
		>
			{label}
			{active && <Check className="size-4 shrink-0" aria-hidden />}
		</button>
	);
}

function Breadcrumb({
	draft,
	generationName,
	picture,
	onBack,
	backLabel,
}: {
	draft: Draft;
	/** The DERIVED generation, shown only once the year has actually settled one. */
	generationName: string | null;
	/** That generation's photo: the shopper sees whether it is their car before answering for it. */
	picture: VehiclePicture | null;
	onBack: () => void;
	backLabel: string;
}) {
	// Year before generation, matching the order the questions were asked.
	const [make, model, generation] = vehicleNameParts(draft.makeName, draft.modelName, generationName);
	const parts = [make, model, draft.year ? String(draft.year) : "", generation].filter(Boolean);
	if (parts.length === 0) return null;
	return (
		<div className="border-border-subtle flex items-center gap-3 border-b pb-2">
			<Button
				type="button"
				variant="ghost"
				size="sm"
				onClick={onBack}
				className="text-brand hover:text-brand-strong hover:bg-surface-primary -ml-2 h-11 shrink-0 gap-1 px-2 font-semibold"
			>
				<ChevronLeft className="h-4 w-4" aria-hidden="true" />
				{backLabel}
			</Button>
			<p className="text-text-secondary min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">
				{parts.join(" · ")}
			</p>
			{picture && <VehicleThumb picture={picture} sizes="96px" loading="eager" className="w-24" />}
		</div>
	);
}

function OptionList({
	legend,
	hint,
	options,
	onPick,
	emptyLabel,
	selected,
	columns = false,
	searchable = false,
	advances = searchable,
	largePictures = false,
}: {
	legend: string;
	hint?: string;
	/** Once one option has a picture, every option keeps the same place for it. */
	options: { key: string; label: string; picture?: VehiclePicture }[];
	onPick: (key: string, label: string) => void;
	emptyLabel: string;
	selected?: string;
	columns?: boolean;
	/** Filter a long list of makes or models locally. Only the server's own options can be picked. */
	searchable?: boolean;
	/** The answer opens the next question instead of remaining selected on this one. */
	advances?: boolean;
	largePictures?: boolean;
}) {
	const common = useTranslations("common");
	const locale = useLocale();
	const [query, setQuery] = useState("");
	const pictured = options.some(({ picture }) => picture);
	const showSearch = searchable && options.length > 8;
	const needle = showSearch ? foldText(query.trim(), locale) : "";
	const visible = needle ? options.filter(({ label }) => foldText(label, locale).includes(needle)) : options;
	return (
		<fieldset className="min-w-0">
			<legend className="text-text-primary mb-3 text-lg leading-snug font-bold tracking-[-0.02em]">
				{legend}
			</legend>
			{hint && <p className="text-text-secondary -mt-2 mb-3 text-sm">{hint}</p>}
			{showSearch && (
				<label className="border-border-default bg-surface-primary focus-within:ring-brand/20 focus-within:border-brand mb-2 flex min-h-12 items-center gap-2 rounded-sm border px-3 focus-within:ring-4">
					<Search className="text-text-secondary size-[1.125rem] shrink-0" aria-hidden />
					<span className="sr-only">{common("search")}</span>
					<input
						type="search"
						autoComplete="off"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						placeholder={common("search")}
						className="text-text-primary placeholder:text-text-secondary min-w-0 flex-1 border-0 bg-transparent p-0 text-base focus:ring-0 focus:outline-hidden"
					/>
				</label>
			)}
			{visible.length === 0 ? (
				<p role="status" className="text-text-secondary py-3 text-sm">
					{needle ? common("noResults") : emptyLabel}
				</p>
			) : (
				<div
					className={cn(
						columns ? "grid grid-cols-3 gap-2" : "flex flex-col",
						!columns && (advances ? "divide-border-subtle divide-y" : "gap-2"),
					)}
				>
					{visible.map((option) => (
						<button
							key={option.key}
							type="button"
							aria-pressed={advances ? undefined : selected === option.key}
							onClick={() => onPick(option.key, option.label)}
							className={cn(
								"text-text-primary hover:bg-surface-primary hover:text-brand focus-visible:ring-ring flex min-h-12 min-w-0 items-center gap-2 py-2 text-[0.9375rem] font-medium [overflow-wrap:anywhere] transition-colors focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset",
								columns
									? "border-border-default justify-center rounded-sm border px-1 text-center tabular-nums"
									: advances
										? "justify-between px-1 text-left"
										: "border-border-default justify-between rounded-sm border px-3 text-left",
								selected === option.key && "border-brand text-brand bg-surface-primary font-semibold",
							)}
						>
							{pictured ? (
								<span className="flex min-w-0 items-center gap-3">
									<VehicleThumb
										picture={option.picture ?? null}
										sizes={largePictures ? "128px" : "72px"}
										className={largePictures ? "w-32" : "w-18"}
									/>
									{option.label}
								</span>
							) : (
								option.label
							)}
							{advances && !columns && (
								<ChevronRight className="text-text-tertiary size-4 shrink-0" aria-hidden />
							)}
							{selected === option.key && <Check className="size-4 shrink-0" aria-hidden />}
						</button>
					))}
				</div>
			)}
		</fieldset>
	);
}
