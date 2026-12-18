import { getTranslations } from "next-intl/server";
import { CircleDotIcon } from "lucide-react";

import { getLocaleFromChannel } from "@/config/locale";
import { tyreFilterHref } from "@/lib/tyre-size/listing-param";
import type { TyreListingFilter as FilterState } from "@/lib/tyre-size/plp-tyre-filter";
import { cn } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { ListingModeSwitch, ListingSelection } from "@/ui/components/fitment/listing-mode-switch";
import { TyreSizeLauncher } from "@/ui/components/vehicle/tyre-size-launcher";

function TyreIcon({ className }: { className?: string }) {
	return (
		<svg
			className={className}
			viewBox="0 0 32 32"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.8"
			aria-hidden="true"
		>
			<circle cx="16" cy="16" r="14" />
			<circle cx="16" cy="16" r="9" />
			<circle cx="16" cy="16" r="2.5" />
			<path d="M16 7v6.5m8.56-.28-6.18 2.01m2.91 8.05-3.82-5.26m-6.76 5.26 3.82-5.26m-7.09-4.8 6.18 2.01" />
		</svg>
	);
}

/**
 * The snow-chain listing's tyre control: what it is doing to this list, and how to undo it.
 *
 * The roof-rack shelf's vehicle control (`VehicleListingFilter`) for a different fact. One product on this shelf is one
 * manufacturer's code and a size fits only a handful of the ~145 of them, so for a shopper who has told the shop the
 * size the narrowed list is the default and the switch is how they see the whole shelf and how they get back. Both
 * sides are plain links to a URL (`?tyres=1` / `?tyres=0`), so the state is shareable and survives a reload.
 *
 * Every state says which of two different things is true: whether the list in front of the shopper has been narrowed.
 * It prints no match count: the number of products that list a size is not the number of rows in THIS listing (a
 * price band or a maker narrows it further), and two totals on one screen is a defect.
 *
 * Before a size is known it is a panel the listing starts with, and its button is the page's green action; once the
 * list is narrowed it shrinks to one line that says so. It says nothing at all when the shop's products could not be
 * read (the listing is then whole and makes no claim) and on any shelf the sizes do not belong to.
 */
export async function TyreListingFilter({
	channel,
	filter,
	basePath,
	searchParams,
	className,
}: {
	channel: string;
	filter: FilterState;
	/** Channel-relative path of this listing; every link of the control is derived from it. */
	basePath: string;
	searchParams: Record<string, string | string[] | undefined>;
	className?: string;
}) {
	if (filter.state === "out-of-scope") return null;
	// The shop's products could not be read: with no size there is nothing to say; with one, the shopper is told that the
	// list is NOT narrowed instead of seeing nothing happen, and keeps the way to change the size.
	if (filter.state === "unavailable" && filter.size === null) return null;

	const locale = getLocaleFromChannel(channel);
	const t = await getTranslations({ locale, namespace: "tyreSize" });
	const tFit = await getTranslations({ locale, namespace: "fitment" });

	// Before a size is known: the question, and the one button that answers it.
	if (filter.state === "no-size") {
		return (
			<div
				data-testid="tyre-listing-ask"
				className={cn(
					"border-border-default bg-surface-card flex flex-col gap-4 rounded-md border p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:p-5",
					className,
				)}
			>
				<div className="flex min-w-0 items-center gap-3.5">
					<span className="bg-surface-accent text-brand grid size-11 shrink-0 place-items-center rounded-sm sm:size-12">
						<TyreIcon className="size-7" />
					</span>
					<div className="min-w-0">
						<p className="text-text-primary text-lg leading-tight font-extrabold tracking-tight text-balance">
							{t("listingPickTitle")}
						</p>
						<p className="text-text-secondary mt-1 text-sm leading-snug text-pretty">
							{t("listingPickBody")}
						</p>
					</div>
				</div>
				<TyreSizeLauncher variant="primary" label={t("fitEnter")} className="h-12 shrink-0 sm:h-11" />
			</div>
		);
	}

	// The size is in the links, so a link that is sent on shows the same list to whoever opens it.
	const linkSize = "size" in filter ? filter.size : null;
	const narrowedHref = tyreFilterHref(basePath, searchParams, true, linkSize);
	const allHref = tyreFilterHref(basePath, searchParams, false, linkSize);
	const changeSize = (
		<TyreSizeLauncher
			label={t("fitChange")}
			className="text-text-link hover:text-text-link-hover min-h-11 justify-center rounded-xs text-sm font-semibold underline-offset-4"
		/>
	);
	const modeSwitch = (current: "narrowed" | "all") => (
		<ListingModeSwitch
			current={current}
			narrowedHref={narrowedHref}
			allHref={allHref}
			groupLabel={t("listingModeGroup")}
			narrowedLabel={t("listingModeTyres", { size: linkSize ?? "" })}
			allLabel={t("listingModeAll")}
			icon={CircleDotIcon}
			testId="tyre-mode-switch"
		/>
	);

	if (filter.state === "unavailable") {
		return (
			<ListingSelection
				testId="tyre-listing-unavailable"
				icon={TyreIcon}
				className={className}
				edit={changeSize}
			>
				<p role="status">{t("listingUnavailable", { size: filter.size ?? "" })}</p>
			</ListingSelection>
		);
	}

	// Not narrowed, with a size known. Either the shopper chose all chains, or nothing the shop lists fits the size —
	// and the words say which, because "you are looking at everything" and "we have nothing for your size" are
	// different things to be told.
	if (filter.state === "offered") {
		// If no list holds the size there is no narrower view to switch to.
		return (
			<ListingSelection
				testId="tyre-listing-offered"
				reason={filter.reason}
				icon={TyreIcon}
				className={className}
				edit={changeSize}
				controls={
					filter.reason === "unlisted" ? (
						<LinkWithChannel
							href="/kontakt"
							className="text-text-link hover:text-text-link-hover inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
						>
							{tFit("listingContact")}
						</LinkWithChannel>
					) : (
						modeSwitch("all")
					)
				}
			>
				<p>
					{filter.reason === "none-fit"
						? t("listingDefaultNone", { size: filter.size })
						: filter.reason === "unlisted"
							? t("listingUnlisted", { size: filter.size })
							: t("listingAllNotice", { size: filter.size })}
				</p>
			</ListingSelection>
		);
	}

	// Narrowed, and nothing matched: the listing's whole content. It says what happened in the shopper's terms and
	// offers the three ways on — everything, another size, a person.
	if (filter.state === "empty") {
		return (
			<div
				data-testid="tyre-listing-empty"
				className={cn(
					"border-border-default bg-surface-card rounded-md border px-5 py-7 text-center shadow-xs sm:px-8 sm:py-10",
					className,
				)}
			>
				<span className="bg-surface-accent text-brand mx-auto grid size-12 place-items-center rounded-sm">
					<TyreIcon className="size-7" />
				</span>
				<h2 className="text-text-primary mt-4 text-lg font-bold tracking-tight text-balance sm:text-xl">
					{t("listingEmptyTitle", { size: filter.size })}
				</h2>
				<p className="text-text-secondary mx-auto mt-2 max-w-xl text-sm sm:text-base">
					{t("listingEmptyBody")}
				</p>
				<div className="mt-5 flex flex-col flex-wrap items-center justify-center gap-1 sm:flex-row sm:gap-x-5">
					<LinkWithChannel
						href={allHref}
						className="bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-ring inline-flex min-h-12 items-center justify-center rounded-xs px-6 py-2 text-sm font-semibold text-balance transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
					>
						{t("listingModeAll")}
					</LinkWithChannel>
					{changeSize}
					<LinkWithChannel
						href="/kontakt"
						className="text-text-link hover:text-text-link-hover inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
					>
						{tFit("listingContact")}
					</LinkWithChannel>
				</div>
			</div>
		);
	}

	// active: narrowed to the products that fit this size (and the ones that depend on an answer the shopper can still
	// give): one line that says so, the switch, and the way to change the size.
	return (
		<ListingSelection
			testId="tyre-listing-active"
			icon={TyreIcon}
			narrowed
			className={className}
			edit={changeSize}
			controls={modeSwitch("narrowed")}
		>
			<p className="text-base leading-tight font-bold tracking-tight tabular-nums sm:text-lg">
				{t("listingActive", { size: filter.size })}
			</p>
		</ListingSelection>
	);
}
