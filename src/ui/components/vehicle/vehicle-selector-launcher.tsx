"use client";

/**
 * The button that opens the one vehicle selector.
 *
 * The header and the homepage hero each used to render a car-shaped button with no
 * `onClick` — two visual stubs, and no reachable selector on any viewport. This is that
 * button, wired to the shared sheet.
 *
 * Both stubs are gone: `header-nav-row.tsx` and `hero-section.tsx` now mount this,
 * through the server-side `ActiveVehicleLauncher` which supplies the saved car's name.
 *
 * Since the 2026-09 redesign the `header` variant is the approved design's filled green
 * button with two lines ("Vybrať vozidlo / Pre jednoduchší výber", or the car and "Zmeniť
 * vozidlo"), and `icon` is the 44px square beside the phone search.
 *
 * `compact` exists because `header` hides its label below `xl`, which is right in a
 * desktop nav row and wrong everywhere else: the nav row itself is `lg:hidden`'s
 * mirror image (`hidden lg:block`), so below 1024px there was NO vehicle selector at
 * all — not in the header, not in the menu. `compact` is the same button with the
 * label kept and allowed to shrink, for the mobile/tablet search row.
 *
 * The header keeps `nav.selectVehicle` ("Vybrať vozidlo"), which CLAUDE.md §5 mandates
 * for that CTA, while the hero keeps `fitment.selectVehicle` ("Vyberte vaše vozidlo").
 * They are two different keys with two different strings and both are correct in place.
 */

import { useState } from "react";
import { ArrowRightIcon, CarIcon, CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";

import { SheetTrigger } from "@/ui/components/ui/sheet";
import { cn } from "@/lib/utils";
import { type RoofType } from "@/lib/fitment/contract";
import { ROOF_LABEL_KEY } from "@/ui/components/fitment/verdict-presentation";
import { isTyreShelfPath } from "@/lib/tyre-size/tyre-shelf-path";
import { launcherHint } from "./launcher-hint";
import { VehicleSelectorSheet, type Draft } from "./vehicle-selector-sheet";

type Variant = "header" | "hero" | "primary" | "compact" | "inline" | "link" | "icon";

type Props = {
	variant?: Variant;
	/** Resolved active-vehicle label. Null renders the generic "choose a vehicle" copy. */
	vehicleLabel?: string | null;
	/**
	 * Overrides both of the above. For surfaces that already name the car right next to
	 * the button — the PDP's compatibility box says "verified for <car>" — where
	 * repeating it on the button says nothing and "choose a vehicle" is the wrong verb
	 * for what the click actually does.
	 */
	label?: string;
	/**
	 * The tyre size the shopper has given (`lib/tyre-size/memory`), as the list spells it. The header buttons carry it
	 * beside the car; with no car it is all they carry, and the click then opens the window on the tyres.
	 */
	tyreSize?: string | null;
	/**
	 * The roof type the shopper confirmed for the car in use. The header's button names it on its second line;
	 * absent or null, the line is what it was.
	 */
	roofType?: RoofType | null;
	/**
	 * Where the window starts. Left out, it starts at the make. A surface that asks for ONE missing
	 * answer about the car in use (a glass roof) passes the car (`draftFromVehicle`).
	 */
	initialDraft?: Draft;
	className?: string;
};

export function VehicleSelectorLauncher({
	variant = "inline",
	vehicleLabel,
	label: labelOverride,
	tyreSize,
	roofType,
	initialDraft,
	className,
}: Props) {
	const [open, setOpen] = useState(false);
	const pathname = usePathname();
	const tNav = useTranslations("nav");
	const tFitment = useTranslations("fitment");
	const tTyre = useTranslations("tyreSize");

	const fallback =
		variant === "header" || variant === "compact" || variant === "icon"
			? tNav("selectVehicle")
			: tFitment("selectVehicle");
	const car = vehicleLabel?.trim() || null;
	// Only the buttons of the header and the phone search row speak of the tyres: the hero, a listing's field and the
	// links are about the car, and the product page has its own box for the size. Beside a car they speak of them only
	// on the snow-chain shelf and its size pages, where the size decides what fits: on a roof-rack shelf it took the
	// place of the car's own facts ("Fixačné body · 265/70 R16", owner, 2026-12-12). With no car the size is all the
	// button carries, and it stays on every page.
	const sizeShown =
		(variant === "header" || variant === "compact" || variant === "icon") &&
		(!car || isTyreShelfPath(pathname));
	const size = sizeShown && tyreSize?.trim() ? tyreSize.trim() : null;
	const tyresOnly = Boolean(size) && !car && !labelOverride?.trim();
	const label = labelOverride?.trim() || car || (size ? tTyre("headerTyres", { size }) : fallback);

	// The header's green button speaks in two lines: what it is and what the click does.
	// "Vybrať vozidlo / Pre jednoduchší výber" without a car; the car and "Zmeniť vozidlo"
	// with one. Its accessible name is those two lines, read in order. A tyre size joins the second line beside a
	// car ("205/55 R16 · Zmeniť") and is the first line with none ("Pneumatiky 205/55 R16 / Zmeniť").
	// A roof the shopper confirmed joins it in front: "Integrované lyžiny · Zmeniť" (`launcher-hint.ts`).
	const roof = car && roofType ? tFitment(ROOF_LABEL_KEY[roofType]) : null;
	const hint = launcherHint(
		{ car, roof, size },
		{
			changeVehicle: tFitment("changeVehicle"),
			changeShort: tTyre("changeShort"),
			selectVehicleHint: tNav("selectVehicleHint"),
			sizeHint: (value) => tTyre("headerHint", { size: value }),
		},
	);
	// The 44px square beside the phone search names the car only to assistive tech; the
	// filled button with a check is how it shows one is chosen.
	const chosen = Boolean(car || size);
	const iconLabel = chosen
		? [
				car ? `${tNav("vehicleSaved")}: ${car}` : null,
				roof,
				size ? tTyre("headerTyres", { size }) : null,
				tFitment("changeVehicle"),
			]
				.filter(Boolean)
				.join(". ")
		: fallback;

	return (
		<VehicleSelectorSheet
			open={open}
			onOpenChange={setOpen}
			initialTab={tyresOnly ? "tyres" : "vehicle"}
			initialDraft={initialDraft}
		>
			{/* Radix's Trigger hardcodes type="button" and forwards it through asChild, so
			    this is safe even inside the PDP's add-to-cart <form>. */}
			<SheetTrigger asChild>
				<button
					type="button"
					aria-label={variant === "header" ? undefined : variant === "icon" ? iconLabel : label}
					aria-haspopup="dialog"
					className={cn(
						// The header's green entry to the vehicle selector: the approved design's filled
						// button with two lines. Below `xl` the nav row has no width for the words, and the
						// car icon alone stands in, named by its title. From `xl` ONE fixed width, whatever
						// the car's name — a long name is cut inside the button, never by pushing into the
						// links beside it — and the same width as its loading placeholder.
						variant === "header" &&
							"bg-cta text-cta-text hover:bg-cta-hover inline-flex h-11 w-11 shrink-0 items-center justify-center gap-2.5 rounded-xs text-left shadow-sm transition-colors xl:w-[16rem] xl:justify-start xl:px-3.5",
						// The homepage hero's one button on a phone (`HeroVehiclePanel`). A floor, not a fixed height:
						// its label takes a second line on a 320 px screen ("Sélectionnez votre véhicule") instead of
						// being cut, as the hero's "Zobraziť nosiče pre moje auto" does.
						variant === "hero" &&
							"bg-cta text-cta-text hover:bg-cta-hover inline-flex min-h-[3.25rem] items-center justify-center gap-2.5 rounded-xs px-6 py-2.5 text-base font-semibold shadow-lg transition-colors",
						// The hero's green button at listing size: the vehicle panel above a roof-rack listing.
						variant === "primary" &&
							"bg-cta text-cta-text hover:bg-cta-hover inline-flex h-11 items-center justify-center gap-2 rounded-xs px-5 text-sm font-semibold whitespace-nowrap transition-colors",
						// `h-11` matches the search field it sits beside, and `whitespace-nowrap`
						// because at 360px the label wrapped inside a fixed-height button and spilled
						// out of it.
						variant === "compact" &&
							"border-status-success-border bg-status-success-bg text-status-success hover:border-cta inline-flex h-11 min-w-0 items-center gap-2 rounded-xs border px-3 text-sm font-medium whitespace-nowrap transition-colors",
						// The phone header's square beside the search: light green without a car, filled
						// with a check once one is chosen.
						variant === "icon" &&
							cn(
								"relative inline-flex h-11 w-11 items-center justify-center rounded-xs border transition-colors",
								chosen
									? "border-cta bg-cta text-cta-text hover:bg-cta-hover"
									: "border-status-success-border bg-status-success-bg text-status-success hover:border-cta",
							),
						variant === "inline" &&
							"border-border-default bg-surface-card text-text-primary hover:border-cta inline-flex min-h-11 items-center gap-2.5 rounded-xs border px-3 text-sm font-medium transition-colors",
						// A text link — "Zmeniť auto" next to the car's name. Its colour is the caller's: white
						// on the dark hero, the link colour on a listing.
						variant === "link" &&
							"inline-flex items-center font-medium underline decoration-1 underline-offset-2 transition-colors",
						"focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
						className,
					)}
				>
					{variant !== "link" && (
						<CarIcon
							className={cn(
								"shrink-0",
								variant === "header" ? "h-5 w-5" : "h-4 w-4",
								variant === "icon" && "h-5 w-5",
							)}
							aria-hidden="true"
						/>
					)}
					{variant === "icon" && chosen && (
						<span
							aria-hidden="true"
							className="bg-surface-card text-cta absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full shadow-sm"
						>
							<CheckIcon className="h-3 w-3" strokeWidth={3} />
						</span>
					)}
					{variant === "header" && (
						// Always in the DOM: below `xl` it is the button's accessible name, from `xl` its face.
						<span className="sr-only min-w-0 flex-1 flex-col leading-tight xl:not-sr-only xl:flex">
							<span className="truncate text-sm font-semibold">{label}</span>
							<span className="truncate text-xs opacity-85">{hint}</span>
						</span>
					)}
					{variant !== "header" && variant !== "icon" && (
						<span
							className={cn(
								variant === "hero" ? "text-center leading-snug text-balance" : "truncate",
								// `compact` shares a 360px row with the search field, where it must shrink.
								variant === "compact" && "max-w-[8.5rem]",
								variant !== "compact" && variant !== "link" && variant !== "hero" && "max-w-[16rem]",
							)}
						>
							{label}
						</span>
					)}
					{variant === "hero" && (
						<ArrowRightIcon
							className="h-[1.125rem] w-[1.125rem] shrink-0"
							strokeWidth={2.25}
							aria-hidden="true"
						/>
					)}
					{/* "Zmeniť vozidlo" after the car's name — but only after the NAME. When the caller has
					    already put the action on the button ("Zmeniť vozidlo" in the PDP's compatibility
					    box), a second one read "Zmeniť vozidlo Zmeniť vozidlo" (owner's screenshots,
					    DE and US, 2026-09-24). */}
					{variant === "inline" && car && !labelOverride?.trim() && (
						<span className="text-text-link ml-auto shrink-0 text-sm font-medium">
							{tFitment("changeVehicle")}
						</span>
					)}
				</button>
			</SheetTrigger>
		</VehicleSelectorSheet>
	);
}
