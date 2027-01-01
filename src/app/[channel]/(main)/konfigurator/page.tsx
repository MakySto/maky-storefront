import { Suspense } from "react";
import { type Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import { getLocaleFromChannel } from "@/config/locale";
import { loadFitmentDataset } from "@/lib/fitment/provider";
import { resolveVehicleOutcome } from "@/lib/fitment/resolve";
import { isDemoDataset, resolveFitmentOffers } from "@/lib/fitment/offers";
import { renderConditions } from "@/lib/fitment/conditions";
import { monthCaveatOf, monthCaveatText } from "@/lib/fitment/month-caveat";
import { describeOfferFit, offerFitsByProduct, productionYearsOf } from "@/lib/fitment/offer-fit";
import { datasetMakeNames, splitSetTitle } from "@/lib/fitment/set-title";
import { setVehicleOf, type SetVehicle } from "@/lib/fitment/set-vehicle";
import { ListingViewSwitch } from "@/ui/components/listing/listing-view-switch";
import { marketHref, REVERSE_MAP } from "@/lib/channel-map";
import { readGarage } from "@/lib/garage/state";
import { smallGenerationPicture } from "@/lib/vehicle-media/released";
import { catalogLanguageForChannel } from "@/lib/catalog-content/language";
import { ConfiguratorResults, type ResultCard } from "@/ui/components/vehicle/configurator-results";
import { PhotoAuthorsLink } from "@/ui/components/vehicle/photo-authors-link";
import { VehicleSelectorLauncher } from "@/ui/components/vehicle/vehicle-selector-launcher";
import { draftFromVehicle } from "@/ui/components/vehicle/draft-from-vehicle";
import { VehicleSummary } from "@/ui/components/vehicle/vehicle-summary";
import {
	BODY_LABEL_KEY,
	CONDITION_LABEL_KEY,
	ROOF_LABEL_KEY,
	variantLabelKey,
} from "@/ui/components/fitment/verdict-presentation";
import { cn } from "@/lib/utils";

/**
 * Roof-rack configurator, v1.
 *
 * It offers ONLY complete roof-rack sets that are verified for the exact vehicle
 * selection and purchasable in this channel. Everything else — an unconfirmed row, a
 * disputed year, a roof box that a fitment row happens to point at — is excluded from
 * the offer and explained instead.
 *
 * `noindex`: the results depend on one visitor's saved car.
 */
export async function generateMetadata(props: { params: Promise<{ channel: string }> }): Promise<Metadata> {
	const { channel } = await props.params;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "configurator" });
	return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function Page(props: { params: Promise<{ channel: string }> }) {
	const { channel } = await props.params;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "configurator" });

	return (
		<section className="max-w-page mx-auto w-full px-4 py-8 sm:px-6 lg:px-8">
			<header>
				<h1 className="text-text-primary text-2xl font-bold sm:text-3xl">{t("title")}</h1>
				<p className="text-text-secondary mt-2 max-w-prose text-sm">{t("description")}</p>
			</header>
			<Suspense fallback={<ConfiguratorSkeleton />}>
				<ConfiguratorContent channel={channel} />
			</Suspense>
		</section>
	);
}

async function ConfiguratorContent({ channel }: { channel: string }) {
	// Explicit opt-out: this subtree reads the garage cookie. Relying on an incidental
	// cookies() call would work today and break the moment it moves behind a boundary.
	await connection();

	const locale = getLocaleFromChannel(channel);
	const t = await getTranslations({ locale, namespace: "configurator" });
	const tf = await getTranslations({ locale, namespace: "fitment" });

	const { dataset } = await loadFitmentDataset();
	// No dataset, no answer — whatever the garage holds. Asked without one, `readGarage` marks
	// every saved car unresolved, and this page used to take that for "no car" and tell a
	// shopper whose car was right there to pick one first, over a selector that would open on
	// an empty list of makes. The data is what is missing, so that is what it says.
	if (!dataset) {
		return (
			<div className="mt-6">
				<Notice title={t("lookupFailed")} />
			</div>
		);
	}

	const language = catalogLanguageForChannel(channel);
	const garage = await readGarage(dataset, language);
	const active = garage.active && !garage.active.unresolved ? garage.active : null;
	const isDemo = isDemoDataset(dataset);

	if (!active) {
		return (
			<div className="mt-6 space-y-4">
				<Notice title={t("selectVehicleFirst")} detail={t("selectVehicleFirstHint")} />
				<VehicleSelectorLauncher variant="inline" />
			</div>
		);
	}

	// The roof is never omitted. Leaving it out when it is unknown reads as "no roof
	// requirement" on a page whose whole subject is which feet fit — the shopper has to
	// be able to see that the answer was computed WITHOUT it.
	const qualifierLabels = [
		active.stored.b ? tf(BODY_LABEL_KEY[active.stored.b]) : null,
		active.stored.r ? tf(ROOF_LABEL_KEY[active.stored.r]) : tf("roofUnconfirmed"),
		// The roof variants the car's generation asks: an unanswered one is said as such, so the shopper
		// can see why sets made for one version are not listed (see `resolve.ts`, "qualifier-not-answered").
		...active.variants.map((variant) => tf(variantLabelKey(variant))),
	].filter((v): v is string => Boolean(v));

	const picture = smallGenerationPicture(active.stored.g, {
		market: REVERSE_MAP[channel] ?? channel,
		language,
	});
	const tc = picture?.credited ? await getTranslations({ locale, namespace: "photoCredits" }) : null;

	const outcome = resolveVehicleOutcome(dataset, active.selection);

	// Verified sets become an offer, and so do the sets whose fit depends on the month of manufacture
	// (Marek, 2026-11-07: a product is never hidden because the shopper gave a year and no month) —
	// but the second kind is listed AFTER the first and never in a fit's words: its card is amber and
	// says from which month the set is valid. An unconfirmed or disputed row is explained below,
	// never listed with a buy button.
	const shown = [...outcome.verified, ...outcome.monthDependent];
	const offers = await resolveFitmentOffers(
		shown.map((o) => o.ref),
		channel,
		locale,
		{ dataset },
	);

	const makeNames = datasetMakeNames(dataset);
	const cards: ResultCard[] = offers.offers.map((offer) => {
		const match = shown.find((o) => o.ref.saleorProductId === offer.saleorProductId);
		const conditions = renderConditions(match?.result.conditions ?? [], locale, (code) => {
			const key = CONDITION_LABEL_KEY[code];
			return key ? tf(key) : null;
		});
		// The roof and the years of the application this set was matched through — the selection's own
		// answer, so the card says which window and which roof the fit rests on.
		const fits = offerFitsByProduct(match?.result.matched ?? [], undefined, productionYearsOf(dataset)).get(
			offer.saleorProductId,
		);
		const fit = describeOfferFit(fits, tf, ROOF_LABEL_KEY);
		const vehicles = (fits?.[0]?.generationIds ?? [])
			.map((generationId) => setVehicleOf(dataset, generationId, catalogLanguageForChannel(channel)))
			.filter((vehicle): vehicle is SetVehicle => vehicle !== null);
		return {
			offer,
			// The page is about one car, named in the summary above: the card prints the model only.
			title: splitSetTitle(offer.name, { brand: offer.brand, makes: makeNames, vehicles }),
			fit,
			conditions: conditions.resolved.map((c) => c.text),
			unresolvedConditions: conditions.unresolvedCount,
			// Offerable is two verdicts, not one, and the card has to be able to tell them
			// apart to state the fit truthfully. The supplier comes from THIS row's own
			// evidence — a product reachable through several applications is judged by its
			// worst row, and the sentence must name that row's source, not a constant.
			verdict: match?.result.verdict ?? "MANUFACTURER_FIT",
			supplier: match?.result.product?.evidence.supplier ?? null,
			monthCaveat:
				match?.result.verdict === "MAY_FIT_BY_MONTH"
					? monthCaveatText(monthCaveatOf(match.result.matched, active.selection.year), tf)
					: null,
		};
	});
	// Certain fits first, the month-dependent ones after them, whatever order the catalogue answered in.
	cards.sort((a, b) => Number(a.verdict === "MAY_FIT_BY_MONTH") - Number(b.verdict === "MAY_FIT_BY_MONTH"));

	return (
		<div className="mt-6 space-y-6">
			<VehicleSummary
				channel={channel}
				makeName={active.makeName}
				modelName={active.modelName}
				generationName={active.generationName}
				year={active.stored.y}
				qualifiers={qualifierLabels}
				picture={picture}
				isDemo={isDemo}
			/>

			{/* The car's generation asks about a version of the car (glass roof, a van's roof height) and the
			    shopper has not said: sets made for one version are held back, and this says why and lets them
			    answer in place (Garage: a car saved before the question existed is asked again, not assumed). */}
			{active.variants.some((variant) => variant.value === null) && (
				<div className="bg-fitment-unconfirmed-bg text-fitment-unconfirmed rounded-lg border border-current/15 p-4">
					<p className="text-sm font-medium">{tf("variantPendingTitle")}</p>
					<p className="mt-1 text-sm opacity-90">{tf("variantPendingDetail")}</p>
					<div className="mt-3">
						<VehicleSelectorLauncher
							variant="inline"
							label={tf("answerVariant")}
							initialDraft={draftFromVehicle(active)}
						/>
					</div>
				</div>
			)}

			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
					<h2 className="text-text-primary text-lg font-semibold">{t("resultsTitle")}</h2>
					<p className="text-text-tertiary text-sm">{t("resultsCount", { count: cards.length })}</p>
				</div>
				{cards.length > 1 && <ListingViewSwitch />}
			</div>

			{cards.length > 0 && <ConfiguratorResults channel={channel} locale={locale} cards={cards} />}

			<EmptyExplanation
				t={t}
				hasOffers={cards.length > 0}
				unanswerable={outcome.unanswerable}
				verifiedCount={shown.length}
				unconfirmedCount={outcome.unconfirmed.length}
				compatibleCount={offers.compatibleCount}
				lookupFailed={offers.lookupFailed}
			/>

			{tc && (
				<p>
					<PhotoAuthorsLink href={marketHref(channel, "/autori-fotiek")} label={tc("title")} />
				</p>
			)}
		</div>
	);
}

/**
 * What to say when there is nothing to show — five different situations that the first
 * version collapsed into one, including saying "this product does not fit" over an empty
 * list on a page where no product had been chosen.
 */
function EmptyExplanation({
	t,
	hasOffers,
	unanswerable,
	verifiedCount,
	unconfirmedCount,
	compatibleCount,
	lookupFailed,
}: {
	t: (key: string) => string;
	hasOffers: boolean;
	unanswerable: boolean;
	verifiedCount: number;
	unconfirmedCount: number;
	compatibleCount: number;
	lookupFailed: boolean;
}) {
	if (hasOffers) return null;
	if (unanswerable) return <Notice title={t("lookupFailed")} />;
	if (lookupFailed) return <Notice title={t("lookupFailed")} />;
	// Verified sets exist for this car, but none is on sale in this channel.
	if (verifiedCount > 0 && compatibleCount > 0) {
		return <Notice title={t("compatibleNotPurchasable")} detail={t("compatibleNotPurchasableDetail")} />;
	}
	// Rows exist but none is trustworthy enough to offer. Not the same as "nothing fits".
	if (unconfirmedCount > 0) {
		return <Notice title={t("noVerifiedSet")} detail={t("noVerifiedSetDetail")} />;
	}
	return <Notice title={t("noOffers")} detail={t("noOffersDetail")} />;
}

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

/** The sets take more than a screen: with the footer kept below it nothing in view jumps when they arrive. */
function ConfiguratorSkeleton() {
	return (
		<div className="mt-6 min-h-screen space-y-4" aria-hidden="true">
			<div className="bg-surface-muted h-24 animate-pulse rounded-lg" />
			<div className="bg-surface-muted h-40 animate-pulse rounded-lg" />
		</div>
	);
}
