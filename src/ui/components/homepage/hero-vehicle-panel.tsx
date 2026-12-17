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

const FRAME =
	"bg-surface-card text-text-primary border-border-subtle rounded-lg border p-4 shadow-lg sm:p-5 lg:flex lg:items-center lg:gap-6 xl:gap-8 xl:px-7 xl:py-6";

function Frame({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
	return (
		<div data-vehicle-frame data-testid="hero-vehicle-panel" className={cn(FRAME, className)}>
			<h2 className="flex items-center gap-3 text-lg leading-tight font-bold tracking-[-0.025em] lg:max-w-[12rem] xl:max-w-[15rem] xl:text-xl">
				<CarIcon aria-hidden strokeWidth={1.7} className="text-brand size-7 shrink-0 xl:size-8" />
				{title}
			</h2>
			{children}
		</div>
	);
}

/** The car in use never filters a shelf by itself. Only the explicit link applies the filter. */
export async function HeroVehiclePanel({ params }: { params: Promise<{ channel: string }> }) {
	await connection();
	const { channel } = await params;

	const { dataset } = await loadFitmentDataset();
	if (!dataset) return null;
	const language = catalogLanguageForChannel(channel) ?? undefined;
	const garage = await readGarage(dataset, language);
	if (garage.status === "disabled") return null;

	const locale = getLocaleFromChannel(channel);
	const [t, tConfigurator, nav] = await Promise.all([
		getTranslations({ locale, namespace: "home" }),
		getTranslations({ locale, namespace: "configurator" }),
		getTranslations({ locale, namespace: "nav" }),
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
			<Frame title={tConfigurator("yourVehicle")}>
				<div className="mt-2 flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 lg:mt-0">
					<p className="min-w-0 text-lg leading-snug font-semibold break-words">{carLabel}</p>
					<VehicleSelectorLauncher
						variant="link"
						label={t("heroChangeCar")}
						className="text-text-link hover:text-text-link-hover min-h-11 shrink-0 text-sm"
					/>
				</div>
				<Link
					href={roofRacksForCar}
					className="bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-cta mt-2 flex min-h-13 items-center justify-center gap-3 rounded-sm px-5 py-3 text-center leading-snug font-semibold text-balance transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 lg:mt-0 lg:max-w-[35%]"
				>
					{t("heroShowForMyCar")}
					<ArrowRightIcon className="size-5 shrink-0" aria-hidden />
				</Link>
			</Frame>
		);
	}

	const first = await loadSelectorStep({ language });
	if (first.unavailable || first.makes.length === 0) return null;

	return (
		<>
			<div data-vehicle-frame className="sm:hidden">
				<VehicleSelectorLauncher
					variant="hero"
					label={nav("selectVehicle")}
					className="w-full justify-between rounded-sm px-5 shadow-sm"
				/>
			</div>
			<Frame title={t("vehicleTitle")} className="hidden sm:block lg:flex">
				<VehicleQuickSelect makes={first.makes} layout="hero" className="mt-3 min-w-0 flex-1 lg:mt-0" />
			</Frame>
		</>
	);
}

/** Match the responsive quick selector without waiting for the visitor's garage. */
export function HeroVehiclePanelSkeleton() {
	return (
		<>
			<span data-vehicle-frame aria-hidden className="bg-cta/40 block h-13 w-full rounded-sm sm:hidden" />
			<div aria-hidden data-vehicle-frame className={cn(FRAME, "hidden sm:block lg:flex")}>
				<span className="bg-surface-muted block h-7 w-48 rounded-sm lg:h-9 lg:w-36" />
				<div className="mt-3 grid flex-1 grid-cols-3 gap-3 lg:mt-0 lg:grid-cols-[1fr_1fr_0.84fr_1.65fr]">
					{[0, 1, 2].map((n) => (
						<span key={n} className="bg-surface-muted h-13 rounded-sm motion-safe:animate-pulse" />
					))}
					<span className="bg-cta/40 col-span-3 h-13 rounded-sm lg:col-span-1" />
				</div>
			</div>
		</>
	);
}
