import { getTranslations } from "next-intl/server";
import { Car, CircleHelp } from "lucide-react";

import { getLocaleFromChannel } from "@/config/locale";
import {
	vehicleFilterHref,
	type VehicleListingFilter as FilterState,
} from "@/lib/fitment/plp-vehicle-filter";
import { cn } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { ListingModeSwitch, ListingSelection } from "@/ui/components/fitment/listing-mode-switch";
import { VehicleSelectorLauncher } from "@/ui/components/vehicle/vehicle-selector-launcher";
import { VehicleQuickSelect } from "@/ui/components/vehicle/vehicle-quick-select";
import { loadSelectorStep } from "@/lib/fitment/selector-actions";
import { catalogLanguageForChannel } from "@/lib/catalog-content/language";

/**
 * The listing's vehicle control: what it is doing to this list, and how to undo it.
 *
 * Since the Thule opening it is a two-way SWITCH, "Pre moje auto" | "Všetky vozidlá", and the one
 * that is on says so twice — in colour and in `aria-current`. A roof-rack shelf holds ~18 000
 * vehicle-specific sets, so for a shopper with a saved car the car's own list is the default; the
 * switch is how they see the whole shelf, and how they get back. Both are plain links to a URL
 * (`?vehicle=1` / `?vehicle=0`), so the state is shareable and survives a reload.
 *
 * Every state says which of two different things is true — whether the list in front of
 * the shopper has been narrowed — because the failure mode of getting that wrong is a
 * shopper concluding that nothing fits their car when the truth is that we could not
 * ask. `unanswerable` and `no-vehicle` therefore say in as many words that the listing
 * is NOT narrowed.
 *
 * It prints no match count. The number of verified sets for a car is not the number of
 * rows in THIS listing — a category or a price range narrows it further — and two
 * different totals on one screen is a defect, not information.
 *
 * It only renders on a shelf the fitment programme covers — the roof-rack sets — where an
 * alphabetical list of thousands of sets is of no use until the car is known. So before a
 * car is chosen it is a panel the listing starts with, and its button is the page's green
 * action; once the filter is on it shrinks to one line that says so and how to undo it.
 * Choosing a car still never narrows the list by itself: that stays an explicit click.
 */
/**
 * "Pre moje auto" | "Všetky vozidlá" — which of the two lists the shopper is looking at. The control itself is the
 * listing switch the snow-chain shelf uses too (`ListingModeSwitch`); this only names the car's two sides.
 */
function ModeSwitch({
	current,
	vehicleHref,
	allHref,
	t,
}: {
	current: "vehicle" | "all";
	vehicleHref: string;
	allHref: string;
	t: (key: string) => string;
}) {
	return (
		<ListingModeSwitch
			current={current === "vehicle" ? "narrowed" : "all"}
			narrowedHref={vehicleHref}
			allHref={allHref}
			groupLabel={t("listingModeGroup")}
			narrowedLabel={t("listingModeVehicle")}
			allLabel={t("listingModeAll")}
			icon={Car}
			testId="vehicle-mode-switch"
		/>
	);
}

export async function VehicleListingFilter({
	channel,
	filter,
	basePath,
	searchParams,
	className,
}: {
	channel: string;
	filter: FilterState;
	/**
	 * Channel-relative path of this listing, e.g. `/products` or `/stresne-boxy`.
	 *
	 * Build it with `categoryUrl()` rather than by hand — every category Saleor holds lives
	 * at the root, and a category this build does not know yet still under `/categories/`,
	 * and every filter link on the page is derived from this string.
	 */
	basePath: string;
	searchParams: Record<string, string | string[] | undefined>;
	className?: string;
}) {
	// Nothing to say when the deployment has no compatibility data at all.
	if (filter.state === "unavailable") return null;

	// Nothing to say on a shelf the programme never assessed either. The control's whole
	// job is to report what it is doing to THIS list; on a roof box listing it is doing
	// nothing, and offering it would only lead to an empty page under a claim we cannot
	// make. Silence is the truthful render, not a smaller banner.
	if (filter.state === "out-of-scope") return null;

	const locale = getLocaleFromChannel(channel);
	const t = await getTranslations({ locale, namespace: "fitment" });

	const changeVehicle = (
		<VehicleSelectorLauncher
			variant="link"
			label={t("listingChangeVehicle")}
			className="text-text-link hover:text-text-link-hover min-h-11 justify-center rounded-xs text-sm font-semibold underline-offset-4"
		/>
	);

	// Before a car is chosen: the approved category page's vehicle bar — the icon and the question,
	// then the three fields and the green button in one row (second pass, 2026-09-24). The same
	// selector's steps (`VehicleQuickSelect`); a car settled by its year goes straight to this
	// listing with the filter on — the button's words are that request — and anything more a car
	// needs is asked in the sheet.
	if (filter.state === "no-vehicle") {
		const first = await loadSelectorStep({ language: catalogLanguageForChannel(channel) ?? undefined });
		if (first.unavailable || first.makes.length === 0) return null;
		return (
			<div
				className={cn(
					"border-border-default bg-surface-card relative isolate overflow-hidden rounded-md border shadow-xs",
					className,
				)}
			>
				<div
					aria-hidden="true"
					className="art-mountains bg-sand-400/60 absolute right-0 bottom-0 -z-10 hidden h-[90%] w-[22%] 2xl:block"
				/>
				<div className="flex flex-col gap-4 p-4 sm:p-5 xl:flex-row xl:items-end xl:gap-8">
					<div className="flex min-w-0 items-center gap-3.5 xl:w-[19rem] xl:shrink-0 xl:self-center">
						<span className="bg-surface-accent text-brand grid size-11 shrink-0 place-items-center rounded-sm sm:size-12">
							<Car className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
						</span>
						<div className="min-w-0">
							<p className="text-text-primary text-lg leading-tight font-extrabold tracking-tight text-balance">
								{t("listingPickTitle")}
							</p>
							<p className="text-text-secondary mt-1 text-sm leading-snug text-pretty">
								{filter.requested ? t("listingNoVehicle") : t("listingPickBody")}
							</p>
						</div>
					</div>
					<VehicleQuickSelect
						makes={first.makes}
						layout="bar"
						afterConfirmPath={vehicleFilterHref(basePath, searchParams, true)}
						className="min-w-0 flex-1"
					/>
				</div>
			</div>
		);
	}

	// The same two links, wherever the switch appears.
	const vehicleHref = vehicleFilterHref(basePath, searchParams, true);
	const allHref = vehicleFilterHref(basePath, searchParams, false);
	const clearHref = allHref;

	// Not narrowed, with a car saved. Either the shopper chose all vehicles, or this listing does not
	// narrow by itself, or the car has nothing verified — and the words say which, because "you are
	// looking at everything" and "we have nothing for your car" are different things to be told.
	if (filter.state === "offered") {
		return (
			<ListingSelection
				icon={Car}
				className={className}
				edit={changeVehicle}
				controls={<ModeSwitch current="all" vehicleHref={vehicleHref} allHref={allHref} t={t} />}
			>
				<p>
					{filter.reason === "none-fit"
						? t("listingDefaultNone", { vehicle: filter.vehicleLabel ?? "" })
						: t("listingAllNotice", { vehicle: filter.vehicleLabel ?? "" })}
				</p>
			</ListingSelection>
		);
	}

	if (filter.state === "unanswerable") {
		return (
			<div
				className={cn(
					"bg-fitment-unconfirmed-bg text-fitment-unconfirmed flex flex-wrap items-center justify-center gap-x-4 gap-y-1 rounded-md border border-current/15 p-3 sm:p-4",
					className,
				)}
			>
				<div className="flex w-full items-center gap-3 sm:flex-1">
					<CircleHelp className="size-5 shrink-0" aria-hidden="true" />
					<p role="status" className="text-sm">
						{t("listingUnanswerable", { vehicle: filter.vehicleLabel ?? "" })}
					</p>
				</div>
				{changeVehicle}
				<LinkWithChannel
					href={clearHref}
					className="text-text-secondary hover:text-text-primary inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
				>
					{t("listingClear")}
				</LinkWithChannel>
			</div>
		);
	}

	// Narrowed to this car's sets and the shop sells none of them: they are hidden, withdrawn or not
	// purchasable here. NOT "nothing fits" (they do) and NOT a silent switch to everything (the
	// shopper asked about their car): the sets exist, they are not for sale yet, and the ways on are
	// the same three.
	if (filter.state === "not-on-sale") {
		return (
			<div
				data-testid="vehicle-not-on-sale"
				className={cn(
					"border-border-default bg-surface-card rounded-md border px-5 py-7 text-center shadow-xs sm:px-8 sm:py-10",
					className,
				)}
			>
				<span className="bg-surface-accent text-brand mx-auto grid size-12 place-items-center rounded-sm">
					<Car className="h-6 w-6" aria-hidden="true" />
				</span>
				<h2 className="text-text-primary mt-4 text-lg font-bold tracking-tight text-balance sm:text-xl">
					{t("listingNotOnSaleTitle", { vehicle: filter.vehicleLabel ?? "" })}
				</h2>
				<p className="text-text-secondary mx-auto mt-2 max-w-xl text-sm sm:text-base">
					{t("listingNotOnSaleBody")}
				</p>
				<div className="mt-5 flex flex-col flex-wrap items-center justify-center gap-1 sm:flex-row sm:gap-x-5">
					<LinkWithChannel
						href={allHref}
						className="bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-ring inline-flex min-h-12 items-center justify-center rounded-xs px-6 py-2 text-sm font-semibold text-balance transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
					>
						{t("listingModeAll")}
					</LinkWithChannel>
					{changeVehicle}
					<LinkWithChannel
						href="/kontakt"
						className="text-text-link hover:text-text-link-hover inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
					>
						{t("listingContact")}
					</LinkWithChannel>
				</div>
			</div>
		);
	}

	// Narrowed on a sub-shelf that holds none of this car's sets: they are on another shelf of the family. Not a dead
	// end: when the page could read them, the car's sets are listed right under this line, and the line only says
	// where they come from. Without them it is the panel with the way to the family's page.
	if (filter.state === "other-shelf") {
		const title = filter.here
			? t("listingOtherShelfHere", { vehicle: filter.vehicleLabel ?? "", category: filter.here })
			: t("listingOtherShelfTitle", { vehicle: filter.vehicleLabel ?? "" });
		if (filter.listed && filter.listed > 0) {
			return (
				<ListingSelection
					icon={Car}
					testId="vehicle-other-shelf"
					className={className}
					edit={changeVehicle}
					controls={<ModeSwitch current="vehicle" vehicleHref={vehicleHref} allHref={allHref} t={t} />}
				>
					<p className="font-semibold">{title}</p>
					<p className="text-text-secondary mt-1 font-normal">
						{t("listingOtherShelfListed", { family: filter.family.name })}
					</p>
					{filter.isDemo && <p className="text-text-tertiary mt-1 text-xs">{t("demoNotice")}</p>}
				</ListingSelection>
			);
		}
		return (
			<div
				data-testid="vehicle-other-shelf"
				className={cn(
					"border-border-default bg-surface-card rounded-md border px-5 py-7 text-center shadow-xs sm:px-8 sm:py-10",
					className,
				)}
			>
				<span className="bg-surface-accent text-brand mx-auto grid size-12 place-items-center rounded-sm">
					<Car className="h-6 w-6" aria-hidden="true" />
				</span>
				<h2 className="text-text-primary mt-4 text-lg font-bold tracking-tight text-balance sm:text-xl">
					{title}
				</h2>
				<p className="text-text-secondary mx-auto mt-2 max-w-xl text-sm sm:text-base">
					{t("listingOtherShelfBody", { family: filter.family.name })}
				</p>
				<div className="mt-5 flex flex-col flex-wrap items-center justify-center gap-1 sm:flex-row sm:gap-x-5">
					<LinkWithChannel
						href={filter.family.path}
						className="bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-ring inline-flex min-h-12 items-center justify-center rounded-xs px-6 py-2 text-sm font-semibold text-balance transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
					>
						{t("listingOtherShelfAction", { category: filter.family.name })}
					</LinkWithChannel>
					<LinkWithChannel
						href={allHref}
						className="text-text-link hover:text-text-link-hover inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
					>
						{t("listingModeAll")}
					</LinkWithChannel>
					{changeVehicle}
				</div>
			</div>
		);
	}

	// Narrowed, and nothing matched: the listing's whole content. It says what happened in the
	// shopper's terms and offers the three ways on — the full range, another car, a person.
	if (filter.state === "empty") {
		return (
			<div
				className={cn(
					"border-border-default bg-surface-card rounded-md border px-5 py-7 text-center shadow-xs sm:px-8 sm:py-10",
					className,
				)}
			>
				<span className="bg-surface-accent text-brand mx-auto grid size-12 place-items-center rounded-sm">
					<Car className="h-6 w-6" aria-hidden="true" />
				</span>
				<h2 className="text-text-primary mt-4 text-lg font-bold tracking-tight text-balance sm:text-xl">
					{t("listingEmptyTitle", { vehicle: filter.vehicleLabel ?? "" })}
				</h2>
				<p className="text-text-secondary mx-auto mt-2 max-w-xl text-sm sm:text-base">
					{t("listingEmptyBody")}
				</p>
				{filter.isDemo && <p className="text-text-tertiary mt-2 text-xs">{t("demoNotice")}</p>}
				<div className="mt-5 flex flex-col flex-wrap items-center justify-center gap-1 sm:flex-row sm:gap-x-5">
					<LinkWithChannel
						href={clearHref}
						className="bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-ring inline-flex min-h-12 items-center justify-center rounded-xs px-6 py-2 text-sm font-semibold text-balance transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
					>
						{t("listingClear")}
					</LinkWithChannel>
					{changeVehicle}
					<LinkWithChannel
						href="/kontakt"
						className="text-text-link hover:text-text-link-hover inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
					>
						{t("listingContact")}
					</LinkWithChannel>
				</div>
			</div>
		);
	}

	// The saved model gets the prominent line. Read the original localized sentence
	// as one unit, without splitting the translation around a model or a year.
	return (
		<ListingSelection
			icon={Car}
			narrowed
			className={className}
			edit={changeVehicle}
			controls={<ModeSwitch current="vehicle" vehicleHref={vehicleHref} allHref={allHref} t={t} />}
		>
			{filter.vehicleLabel ? (
				<>
					<p className="sr-only">{t("listingActive", { vehicle: filter.vehicleLabel })}</p>
					<div aria-hidden="true">
						<p className="text-status-success text-xs font-semibold">{t("listingApply")}</p>
						<p className="mt-0.5 text-[0.9375rem] leading-tight font-bold tracking-tight text-balance sm:text-lg">
							{filter.vehicleLabel}
						</p>
					</div>
				</>
			) : (
				<p className="text-base font-bold">{t("listingApply")}</p>
			)}
			{filter.monthDependent && (
				<p className="text-fitment-unconfirmed mt-1 text-sm" data-testid="listing-month-note">
					{t("monthNoteListing")}
				</p>
			)}
			{filter.isDemo && <p className="text-text-tertiary mt-1 text-xs">{t("demoNotice")}</p>}
		</ListingSelection>
	);
}
