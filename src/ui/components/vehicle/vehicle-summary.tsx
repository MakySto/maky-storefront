import { getTranslations } from "next-intl/server";
import { Car } from "lucide-react";

import { getLocaleFromChannel } from "@/config/locale";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { fullVehicleName } from "@/lib/fitment/vehicle-name";
import type { VehiclePicture } from "@/lib/vehicle-media/released";
import { cn } from "@/lib/utils";
import { VehicleSelectorLauncher } from "./vehicle-selector-launcher";
import { VehicleThumb } from "./vehicle-thumb";

/**
 * The configurator's header: which car we are shopping for. Nothing more.
 *
 * It deliberately makes no compatibility claim. The first version put a large green
 * "Overená kompatibilita — táto zostava je overená" panel here, above a list of sets,
 * before any set had been chosen: a verdict about a product, rendered where no product
 * exists. The mirror-image bug was an empty list under "Nepasuje na vaše vozidlo",
 * answering a question about a product nobody had selected.
 *
 * Verdicts and mounting conditions belong to a specific set, so they live on its card.
 */
export async function VehicleSummary({
	channel,
	makeName,
	modelName,
	generationName,
	year,
	qualifiers,
	picture = null,
	isDemo,
	className,
}: {
	channel: string;
	makeName: string | null;
	modelName: string | null;
	generationName: string | null;
	year: number | null;
	/** Already-translated qualifier labels, e.g. ["Kombi", "Integrované lyžiny"]. */
	qualifiers: string[];
	picture?: VehiclePicture | null;
	isDemo: boolean;
	className?: string;
}) {
	const locale = getLocaleFromChannel(channel);
	const t = await getTranslations({ locale, namespace: "configurator" });
	const tf = await getTranslations({ locale, namespace: "fitment" });

	const label = fullVehicleName(makeName, modelName, generationName);
	const details = [year ? String(year) : null, ...qualifiers].filter(Boolean).join(" · ");

	return (
		<section
			className={cn("border-border-default rounded-lg border p-4", className)}
			aria-label={t("yourVehicle")}
		>
			<div className="flex flex-wrap items-center gap-x-4 gap-y-3">
				{picture ? (
					<VehicleThumb picture={picture} sizes="(min-width: 640px) 128px, 80px" className="w-20 sm:w-32" />
				) : (
					<Car className="text-text-tertiary h-5 w-5 shrink-0" aria-hidden="true" />
				)}
				{/*
				 * A floor, not `min-w-0`. With no width of its own this column took whatever the
				 * launcher left over, so wherever the actions still fitted beside it the row never
				 * wrapped and the name went one word per line — "MAN / TGE UY / 2020 · / Van · /
				 * Pevné / body" at 500 px, "VOLK / SWAG / EN" at 600 px. With a floor `flex-wrap`
				 * moves the actions to their own line instead, as in `in-use-vehicle`.
				 */}
				<div className="min-w-[12rem] flex-1">
					<p className="text-text-tertiary text-xs font-medium tracking-wide uppercase">{t("yourVehicle")}</p>
					{/*
					 * Wraps rather than truncates. This is the FULL form, on the page whose
					 * whole subject is this vehicle, and at 360 px `truncate` cut it to
					 * "Typ strechy nepotvrd…" — hiding exactly the fact the shopper has to
					 * check. The header button may truncate; this may not.
					 */}
					<p className="text-text-primary text-sm font-semibold break-words">{label || "—"}</p>
					{details && <p className="text-text-secondary text-sm break-words">{details}</p>}
				</div>
				{/*
				 * `min-w-0` on the group and on the button, so a long name is cut inside the button.
				 * Without them the button could not shrink below its whole label: with the longest
				 * name in the dataset ("VOLKSWAGEN Golf VIII Alltrack Golf VIII Alltrack") it ran
				 * past the box and the page scrolled sideways at 390 px and below.
				 */}
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<VehicleSelectorLauncher variant="inline" vehicleLabel={label || null} className="min-w-0" />
					<LinkWithChannel
						href="/garage"
						className="text-text-secondary hover:text-text-primary text-sm underline underline-offset-4"
					>
						{tf("myGarage")}
					</LinkWithChannel>
				</div>
			</div>

			{isDemo && (
				<p className="bg-fitment-unconfirmed-bg text-fitment-unconfirmed mt-3 rounded-md px-3 py-2 text-xs font-medium">
					{tf("demoNotice")}
				</p>
			)}
		</section>
	);
}
