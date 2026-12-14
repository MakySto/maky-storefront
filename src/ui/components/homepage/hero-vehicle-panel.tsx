import { type ReactNode } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { ArrowRightIcon, CarIcon } from "lucide-react";
import { getLocaleFromChannel } from "@/config/locale";
import { categoryUrlFor } from "@/config/category-routes";
import { marketHref } from "@/lib/channel-map";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { vehicleFilterHref } from "@/lib/fitment/plp-vehicle-filter";
import { loadSelectorStep } from "@/lib/fitment/selector-actions";
import { readGarage } from "@/lib/garage/state";
import { catalogLanguageForChannel } from "@/lib/catalog-content/language";
import { vehicleShortLabel } from "@/lib/garage/label";
import { cn } from "@/lib/utils";
import { VehicleQuickSelect } from "@/ui/components/vehicle/vehicle-quick-select";
import { VehicleSelectorLauncher } from "@/ui/components/vehicle/vehicle-selector-launcher";

/** The hero's ground: the dark one under a photograph, or the light one under a product cut-out. */
export type HeroTone = "dark" | "light";

const PANEL: Record<HeroTone, string> = {
	dark: "border-text-inverse/20 bg-scrim/55 text-text-inverse backdrop-blur-sm",
	light: "border-border-default bg-surface-card text-text-primary shadow-lg",
};

const KICKER: Record<HeroTone, string> = {
	dark: "text-text-inverse/80",
	light: "text-text-secondary",
};

function Frame({
	tone,
	kicker,
	className,
	children,
}: {
	tone: HeroTone;
	kicker: string;
	className?: string;
	children: ReactNode;
}) {
	return (
		<div
			data-testid="hero-vehicle-panel"
			className={cn("w-full max-w-xl rounded-sm border p-4 sm:p-5", PANEL[tone], className)}
		>
			<p className={cn("text-[0.6875rem] leading-4 font-semibold tracking-[0.14em] uppercase", KICKER[tone])}>
				{kicker}
			</p>
			{children}
		</div>
	);
}

/**
 * The car, asked in the hero itself (proposal of 2026-11-28, PR 2): the one place on the homepage
 * where the shopper says which car, instead of a button in the hero and a second block with three
 * fields under the categories.
 *
 * Without a car: "Vyberte svoje vozidlo" and the selector's own three fields (`VehicleQuickSelect`,
 * the same steps as the sheet, and the sheet asks whatever three fields cannot). On a phone the
 * three fields and their button were four rows, 288 px, and on a first visit the green button
 * was under the cookie bar (measured at 390 × 844, 2026-12-14: its top at 831 in Slovak, 765 in
 * German, 739 in the USA, the bar's at 584 to 659). Below `sm` the panel is therefore the ONE green
 * button that opens the same selector, where each step has the whole screen; the three fields
 * stay from `sm` up, where they are one row. With a car in use:
 * its name, "Zmeniť auto", and the explicit green "Zobraziť nosiče pre moje auto", which opens the
 * roof racks WITH the vehicle filter on: a car merely in use never narrows a listing by itself.
 * Trying a car is USE, never a save to the garage.
 *
 * Request-time (it reads the car in use), behind its own Suspense boundary with a same-size
 * skeleton. Renders nothing when the vehicle feature cannot act (no dataset, no garage, no makes),
 * like the header launcher.
 */
export async function HeroVehiclePanel({
	params,
	tone,
}: {
	params: Promise<{ channel: string }>;
	tone: HeroTone;
}) {
	await connection();
	const { channel } = await params;

	const { dataset } = await loadFitmentDataset();
	if (!dataset) return null;
	const language = catalogLanguageForChannel(channel) ?? undefined;
	const garage = await readGarage(dataset, language);
	if (garage.status === "disabled") return null;

	const locale = getLocaleFromChannel(channel);
	const [t, tConfigurator] = await Promise.all([
		getTranslations({ locale, namespace: "home" }),
		getTranslations({ locale, namespace: "configurator" }),
	]);
	const active = garage.active && !garage.active.unresolved ? garage.active : null;
	const carLabel = active ? vehicleShortLabel({ ...active, year: active.stored.y }) : null;

	if (carLabel) {
		const roofRacksForCar = vehicleFilterHref(
			marketHref(channel, categoryUrlFor(channel, "stresne-nosice")),
			{},
			true,
		);
		return (
			<Frame tone={tone} kicker={tConfigurator("yourVehicle")}>
				<p className="mt-1 flex min-w-0 items-baseline justify-between gap-3">
					<span className="min-w-0 text-lg leading-snug font-bold">{carLabel}</span>
					<VehicleSelectorLauncher
						variant="link"
						label={t("heroChangeCar")}
						className={cn(
							"shrink-0 text-sm",
							tone === "dark"
								? "text-text-inverse/90 hover:text-text-inverse"
								: "text-text-link hover:text-text-link-hover",
						)}
					/>
				</p>
				<Link
					href={roofRacksForCar}
					className="bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-cta mt-3 flex min-h-[3.25rem] w-full items-center justify-center gap-2.5 rounded-xs px-5 py-2.5 text-base font-semibold shadow-lg transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden sm:px-6"
				>
					<CarIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
					{/* Two lines on a phone rather than "Zobraziť nosiče pre moje a…": the label is 26 to 39
					    characters across the markets and only English fits one line at 390 px. */}
					<span className="text-center leading-snug text-balance">{t("heroShowForMyCar")}</span>
					<ArrowRightIcon
						className="h-[1.125rem] w-[1.125rem] shrink-0"
						strokeWidth={2.25}
						aria-hidden="true"
					/>
				</Link>
			</Frame>
		);
	}

	const first = await loadSelectorStep({ language });
	if (first.unavailable || first.makes.length === 0) return null;

	return (
		<>
			<VehicleSelectorLauncher variant="hero" className="w-full max-w-xl sm:hidden" />
			<Frame tone={tone} kicker={t("vehicleTitle")} className="hidden sm:block">
				<VehicleQuickSelect makes={first.makes} layout="hero" className="mt-3" />
			</Frame>
		</>
	);
}

/**
 * The panel while the car in use streams in, in the shape of the panel without a car so the hero
 * does not move when it lands: on a phone the one green button, from `sm` the frame with the three
 * fields and the button as shapes in the same grid.
 */
export function HeroVehiclePanelSkeleton({ tone }: { tone: HeroTone }) {
	const field = tone === "dark" ? "bg-text-inverse/15" : "bg-surface-secondary";
	return (
		<>
			<span aria-hidden="true" className="bg-cta/40 block h-[3.25rem] w-full max-w-xl rounded-xs sm:hidden" />
			<div
				aria-hidden="true"
				className={cn("hidden w-full max-w-xl rounded-sm border p-4 sm:block sm:p-5", PANEL[tone])}
			>
				<span className={cn("block h-4 w-40 rounded-xs", field)} />
				<div className="mt-3 grid gap-3 sm:grid-cols-3">
					<span className={cn("block h-12 animate-pulse rounded-xs", field)} />
					<span className={cn("block h-12 animate-pulse rounded-xs", field)} />
					<span className={cn("block h-12 animate-pulse rounded-xs", field)} />
					<span className="bg-cta/40 block h-12 rounded-xs sm:col-span-3" />
				</div>
			</div>
		</>
	);
}
