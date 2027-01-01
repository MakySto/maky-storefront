import { Suspense } from "react";
import { type Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import { getLocaleFromChannel } from "@/config/locale";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { vehicleDisplayName } from "@/lib/garage/label";
import { readGarage, type ResolvedVehicle } from "@/lib/garage/state";
import { catalogLanguageForChannel } from "@/lib/catalog-content/language";
import { marketHref, REVERSE_MAP } from "@/lib/channel-map";
import { GARAGE_MAX_VEHICLES } from "@/lib/garage/cookie";
import { smallGenerationPicture } from "@/lib/vehicle-media/released";
import { GarageList } from "@/ui/components/vehicle/garage-list";
import { InUseVehicle } from "@/ui/components/vehicle/in-use-vehicle";
import { PhotoAuthorsLink } from "@/ui/components/vehicle/photo-authors-link";
import { VehicleSelectorLauncher } from "@/ui/components/vehicle/vehicle-selector-launcher";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { cn } from "@/lib/utils";

/**
 * The guest garage.
 *
 * `robots: noindex` because the whole page is one visitor's saved cars — there is
 * nothing here for a crawler, and CLAUDE.md §11 wants personalised surfaces kept out of
 * the index and the sitemap. `noindex` is the mechanism, not a robots.txt `Disallow`: a
 * disallowed URL can never be crawled again, so it can never be de-indexed either.
 */
export async function generateMetadata(props: { params: Promise<{ channel: string }> }): Promise<Metadata> {
	const { channel } = await props.params;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "garage" });
	return {
		title: t("title"),
		robots: { index: false, follow: false },
	};
}

export default async function Page(props: { params: Promise<{ channel: string }> }) {
	const { channel } = await props.params;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "garage" });

	return (
		<section className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
			<header>
				<h1 className="text-text-primary text-2xl font-bold sm:text-3xl">{t("title")}</h1>
				<p className="text-text-secondary mt-2 max-w-prose text-sm">{t("description")}</p>
			</header>

			{/* The saved vehicles come from a cookie, so this subtree is request-time and
			    must not be pulled into the prerendered shell. The fallback reserves height
			    so the page does not jump when it streams in. */}
			<Suspense fallback={<GarageSkeleton />}>
				<GarageContent channel={channel} />
			</Suspense>
		</section>
	);
}

async function GarageContent({ channel }: { channel: string }) {
	// Explicit, not incidental. Relying on the cookie read inside readGarage() to make
	// this dynamic would work today and stop working the moment that call moves behind
	// another boundary — the trap documented in odstupenie-od-zmluvy/page.tsx:36-39.
	await connection();

	const locale = getLocaleFromChannel(channel);
	const t = await getTranslations({ locale, namespace: "garage" });
	const { dataset, status } = await loadFitmentDataset();
	const language = catalogLanguageForChannel(channel);
	const garage = await readGarage(dataset, language);

	if (garage.status === "disabled") {
		return <Notice title={t("notConfigured")} detail={t("notConfiguredDetail")} className="mt-6" />;
	}

	// A car that no longer resolves is not shown by a photo either.
	const pictureOf = (vehicle: ResolvedVehicle) =>
		vehicle.unresolved
			? null
			: smallGenerationPicture(vehicle.stored.g, { market: REVERSE_MAP[channel] ?? channel, language });
	const inUse = garage.activeIsSaved ? null : garage.active;
	const inUsePicture = inUse && pictureOf(inUse);
	const savedPictures = garage.vehicles.map(pictureOf);
	const credited = [inUsePicture, ...savedPictures].some((picture) => picture?.credited);
	const tc = credited ? await getTranslations({ locale, namespace: "photoCredits" }) : null;

	return (
		<div className="mt-6 space-y-6">
			{status.isFixture && <DemoNotice channel={channel} />}

			{garage.repaired && <Notice title={t("recovered")} />}

			{!dataset && <Notice title={t("unavailable")} detail={t("unavailableDetail")} />}

			{/*
			 * The car in use but not saved, above the saved list. Selecting a vehicle no
			 * longer writes to the garage, so without this card the shopper would have no
			 * way to keep one — and no sign of which car the site is currently using.
			 */}
			{inUse && (
				<InUseVehicle
					label={vehicleDisplayName(inUse)}
					year={inUse.stored.y}
					roofType={inUse.stored.r ?? null}
					variants={inUse.variants}
					picture={inUsePicture}
					atLimit={garage.vehicles.length >= GARAGE_MAX_VEHICLES}
				/>
			)}

			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="text-text-tertiary text-sm">
					{t("savedCount", { count: garage.vehicles.length, max: GARAGE_MAX_VEHICLES })}
				</p>
				{garage.vehicles.length < GARAGE_MAX_VEHICLES && dataset && (
					<VehicleSelectorLauncher variant="inline" />
				)}
			</div>

			{/*
			 * The empty state is about the SAVED list, but it reads as "you have no
			 * vehicle" — which contradicts the card above it and the vehicle named in the
			 * header. With a car in use the invitation is already on that card, so this
			 * block would only tell the shopper something untrue about their own screen.
			 * A first-time visitor — nothing saved AND nothing in use — still sees it.
			 */}
			{garage.vehicles.length === 0 && !garage.active ? (
				<div className="border-border-default rounded-lg border border-dashed p-8 text-center">
					<p className="text-text-primary text-sm font-medium">{t("empty")}</p>
					<p className="text-text-tertiary mt-1 text-sm">{t("emptyHint")}</p>
					{dataset && (
						<div className="mt-4 flex justify-center">
							<VehicleSelectorLauncher variant="inline" />
						</div>
					)}
				</div>
			) : (
				<>
					<GarageList
						vehicles={garage.vehicles.map((v, index) => ({
							makeName: v.makeName,
							modelName: v.modelName,
							generationName: v.generationName,
							year: v.stored.y,
							roofType: v.stored.r ?? null,
							variants: v.variants,
							unresolved: v.unresolved,
							picture: savedPictures[index],
							choose: v.choose
								? {
										makeId: v.choose.makeId,
										modelId: v.choose.modelId,
										options: v.choose.candidates.map(
											(g) => `${g.name} (${g.productionYearFrom}–${g.productionYearTo ?? ""})`,
										),
									}
								: null,
						}))}
						activeIndex={garage.activeIndex}
					/>
					{garage.vehicles.length >= GARAGE_MAX_VEHICLES && (
						<p className="text-text-tertiary text-sm">{t("limitReached", { max: GARAGE_MAX_VEHICLES })}</p>
					)}
					<div className="flex flex-wrap gap-3">
						<LinkWithChannel
							href="/konfigurator"
							className="bg-action-primary text-action-primary-text hover:bg-action-primary-hover inline-flex h-10 items-center rounded-md px-4 text-sm font-medium transition-colors"
						>
							{t("openConfigurator")}
						</LinkWithChannel>
						<LinkWithChannel
							href="/products"
							className="border-border-default text-text-primary hover:bg-surface-muted inline-flex h-10 items-center rounded-md border px-4 text-sm font-medium transition-colors"
						>
							{t("browseCompatible")}
						</LinkWithChannel>
					</div>
				</>
			)}

			{tc && (
				<p>
					<PhotoAuthorsLink href={marketHref(channel, "/autori-fotiek")} label={tc("title")} />
				</p>
			)}
		</div>
	);
}

async function DemoNotice({ channel }: { channel: string }) {
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "fitment" });
	return <Notice title={t("demoNotice")} />;
}

/**
 * Class names are LITERAL on purpose. Tailwind scans source text for complete class
 * strings, so an interpolated `bg-fitment-${tone}-bg` compiles to no CSS at all — and
 * under Tailwind v4 an undefined utility emits nothing and still passes the build.
 */
function Notice({ title, detail, className }: { title: string; detail?: string; className?: string }) {
	return (
		<div
			className={cn(
				"bg-fitment-unconfirmed-bg text-fitment-unconfirmed rounded-lg border border-current/15 p-4",
				className,
			)}
		>
			<p className="text-sm font-medium">{title}</p>
			{detail && <p className="mt-1 text-sm opacity-90">{detail}</p>}
		</div>
	);
}

/** As tall as the garage with one car, so that the footer does not jump when the car arrives. */
function GarageSkeleton() {
	return (
		<div className="mt-6 min-h-[25rem] space-y-3 sm:min-h-72" aria-hidden="true">
			<div className="bg-surface-muted h-10 w-48 animate-pulse rounded-md" />
			<div className="bg-surface-muted h-24 animate-pulse rounded-lg" />
		</div>
	);
}
