"use client";

/**
 * The saved-vehicle list.
 *
 * Client-side only because removing a car and switching the active one are mutations,
 * and a server component render cannot write a cookie. The vehicles themselves arrive
 * already resolved from the server — names are never stored in the cookie, so they are
 * always current and always in the right language.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Car, Check, Loader2, Trash2 } from "lucide-react";

import { Button } from "@/ui/components/ui/button";
import { cn } from "@/lib/utils";
import { removeVehicle, setActiveVehicle } from "@/lib/garage/actions";
import { ROOF_LABEL_KEY, variantLabelKey } from "@/ui/components/fitment/verdict-presentation";
import { type VariantDetail, vehicleDisplayName } from "@/lib/garage/label";
import { type RoofType } from "@/lib/fitment/contract";
import type { VehiclePicture } from "@/lib/vehicle-media/released";
import { ChooseGeneration } from "./choose-generation";
import { VehicleThumb } from "./vehicle-thumb";

export type GarageListVehicle = {
	makeName: string | null;
	modelName: string | null;
	generationName: string | null;
	year: number;
	roofType: RoofType | null;
	/** The glass-roof / roof-height questions the car's generation asks, with the answers given. */
	variants?: VariantDetail[];
	unresolved: boolean;
	picture?: VehiclePicture | null;
	/** The car's generation was merged by CFM and the year does not settle which remains. */
	choose?: { makeId: string; modelId: string; options: string[] } | null;
};

export function GarageList({
	vehicles,
	activeIndex,
}: {
	vehicles: GarageListVehicle[];
	activeIndex: number;
}) {
	const t = useTranslations("garage");
	const tf = useTranslations("fitment");
	const router = useRouter();
	const [busy, setBusy] = useState<number | null>(null);
	const [pending, startTransition] = useTransition();

	const run = (index: number, action: () => Promise<unknown>) => {
		setBusy(index);
		startTransition(async () => {
			await action();
			setBusy(null);
			router.refresh();
		});
	};

	return (
		<ul className="space-y-3">
			{vehicles.map((vehicle, index) => {
				const isActive = index === activeIndex;
				const label = vehicleDisplayName(vehicle);

				return (
					<li
						key={`${label ?? "unresolved"}-${vehicle.year}-${index}`}
						className={cn(
							"border-border-default flex flex-wrap items-center gap-3 rounded-lg border p-4",
							isActive && "border-action-primary bg-surface-muted",
						)}
					>
						{vehicle.picture ? (
							<VehicleThumb
								picture={vehicle.picture}
								sizes="(min-width: 640px) 128px, 80px"
								className="w-20 sm:w-32"
							/>
						) : (
							<Car className="text-text-tertiary h-5 w-5 shrink-0" aria-hidden="true" />
						)}

						{/*
						 * A floor, not `min-w-0` — the flaw `in-use-vehicle` and `vehicle-summary` had. A
						 * column that may shrink to nothing never makes `flex-wrap` wrap, so at 360 px
						 * "Nastaviť ako aktívne" and the bin kept the line and the name broke inside its
						 * words: "VOL / KSW / AGE / N / Tran / sport / er T5".
						 */}
						<div className="min-w-[12rem] flex-1">
							{vehicle.unresolved && vehicle.choose && vehicle.makeName && vehicle.modelName ? (
								// CFM merged this car's generation into others and its year does not say which.
								// Make, model and year are kept; the one open question goes to the shopper.
								<>
									<p className="text-text-primary text-sm font-medium break-words">
										{[vehicle.makeName, vehicle.modelName].join(" ")}
									</p>
									<p className="text-text-tertiary text-sm">{vehicle.year}</p>
									<p className="text-fitment-unconfirmed text-sm">
										{t("chooseGenerationHint", { options: vehicle.choose.options.join(" / ") })}
									</p>
									<ChooseGeneration
										draft={{
											makeId: vehicle.choose.makeId,
											makeName: vehicle.makeName,
											modelId: vehicle.choose.modelId,
											modelName: vehicle.modelName,
											year: vehicle.year,
										}}
									/>
								</>
							) : vehicle.unresolved ? (
								// The ids no longer match the dataset. The car is kept and flagged
								// rather than deleted or matched to something similar-looking.
								<>
									<p className="text-fitment-unconfirmed text-sm font-medium">{t("unresolved")}</p>
									<p className="text-text-tertiary text-sm">{vehicle.year}</p>
								</>
							) : (
								<>
									{/* Wraps: a saved car the shopper is choosing between must be readable in full. */}
									<p className="text-text-primary text-sm font-medium break-words">{label}</p>
									<p className="text-text-tertiary text-sm">
										{vehicle.year}
										{` · ${vehicle.roofType ? tf(ROOF_LABEL_KEY[vehicle.roofType]) : tf("roofUnconfirmed")}`}
										{(vehicle.variants ?? []).map((variant) => ` · ${tf(variantLabelKey(variant))}`)}
									</p>
								</>
							)}
						</div>

						{/* One group, so the actions wrap together rather than leaving the bin alone on a line. */}
						<div className="flex items-center gap-3">
							{isActive ? (
								<span className="bg-fitment-fits-bg text-fitment-fits inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium">
									<Check className="h-3.5 w-3.5" aria-hidden="true" />
									{t("active")}
								</span>
							) : (
								<Button
									type="button"
									variant="ghost"
									size="sm"
									disabled={pending || vehicle.unresolved}
									onClick={() => run(index, () => setActiveVehicle(index))}
								>
									{busy === index && pending && (
										<Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
									)}
									{t("setActive")}
								</Button>
							)}

							<Button
								type="button"
								variant="ghost"
								size="sm"
								disabled={pending}
								aria-label={t("removeConfirm", { vehicle: label ?? String(vehicle.year) })}
								onClick={() => run(index, () => removeVehicle(index))}
								className="text-fitment-no-fit"
							>
								<Trash2 className="h-4 w-4" aria-hidden="true" />
								<span className="sr-only sm:not-sr-only">{t("remove")}</span>
							</Button>
						</div>
					</li>
				);
			})}
		</ul>
	);
}
