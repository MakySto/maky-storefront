import { Suspense } from "react";
import { type Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import { getLocaleFromChannel } from "@/config/locale";
import { catalogLanguageForChannel, loadCatalogView } from "@/lib/catalog-content/resolve";
import { ancestorsOf, nodeLabel } from "@/lib/catalog-content/tree";
import { REVERSE_MAP, marketHref } from "@/lib/channel-map";
import { fullVehicleName } from "@/lib/fitment/vehicle-name";
import { creditedPictures } from "@/lib/vehicle-media/released";
import { Breadcrumbs } from "@/ui/components/breadcrumbs";

type Params = { params: Promise<{ channel: string }> };

/**
 * `/{market}/autori-fotiek`: who made the car photos this market shows, and under which licence (owner,
 * 2026-12-22: the authors on one shared page, not beside the car). The pages with the photos link here.
 *
 * Not for search: it answers a question about a photo, not a shopper's. With no such photo, or with the pictures
 * switched off, it says so and nothing links to it.
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
	const { channel } = await params;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "photoCredits" });
	return { title: t("title"), robots: { index: false, follow: true } };
}

export default async function Page({ params }: Params) {
	const { channel } = await params;
	const locale = getLocaleFromChannel(channel);
	const [t, tNav] = await Promise.all([
		getTranslations({ locale, namespace: "photoCredits" }),
		getTranslations({ locale, namespace: "nav" }),
	]);
	return (
		<section className="max-w-page mx-auto w-full px-4 pt-5 pb-16 sm:px-6 lg:px-8">
			<Breadcrumbs
				items={[
					{ label: tNav("home"), href: marketHref(channel) },
					{ label: t("title"), href: marketHref(channel, "/autori-fotiek") },
				]}
			/>
			<h1 className="text-category-heading mt-4 text-3xl leading-tight font-extrabold tracking-[-0.03em] sm:text-4xl">
				{t("title")}
			</h1>
			<Suspense fallback={<div className="min-h-screen" aria-hidden />}>
				<Credits channel={channel} />
			</Suspense>
		</section>
	);
}

async function Credits({ channel }: { channel: string }) {
	// The list as it is now: a photo withdrawn a minute ago is not credited any more, a new one is.
	await connection();
	const locale = getLocaleFromChannel(channel);
	const market = REVERSE_MAP[channel] ?? channel;
	const language = catalogLanguageForChannel(channel);
	const [t, view] = await Promise.all([
		getTranslations({ locale, namespace: "photoCredits" }),
		language ? loadCatalogView(language, market) : null,
	]);
	const pictures = !view?.ready
		? []
		: creditedPictures(market)
				.flatMap((picture) => {
					// A vehicle this market does not have has no page here that could show its photo.
					const node = view.tree.byVehicleId.get(picture.vehicleId);
					if (!node) return [];
					const [make, model, generation] = [...ancestorsOf(view.tree, node), node].map(nodeLabel);
					return [{ ...picture, car: fullVehicleName(make, model, generation) }];
				})
				.sort((a, b) => a.car.localeCompare(b.car, locale));
	if (pictures.length === 0) return <p className="text-text-secondary mt-3">{t("empty")}</p>;

	const link =
		"text-brand focus-visible:ring-ring rounded-xs underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden";
	return (
		<>
			<p className="text-text-secondary mt-3 max-w-3xl leading-relaxed">
				{[
					t("intro"),
					pictures.some(({ aiEdited }) => aiEdited) && t("ai"),
					// That licence passes on to what is made from the photo, so whoever wants our version may take it.
					pictures.some(({ credit }) => credit.license.url.includes("/by-sa/")) && t("shareAlike"),
				]
					.filter(Boolean)
					.join(" ")}
			</p>
			{/* A table's rows, and on a phone one block per photo: four columns of names do not fit there. */}
			<ul className="border-border-default divide-border-default mt-6 divide-y border-y text-sm">
				{pictures.map(({ mediaId, car, credit }) => (
					<li
						key={mediaId}
						className="grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,5fr)_minmax(0,2fr)]"
					>
						<span className="text-text-primary font-semibold">{car}</span>
						<span className="text-text-primary wrap-anywhere">{t("author", { name: credit.author })}</span>
						<span className="wrap-anywhere">
							<a className={link} href={credit.sourceUrl} rel="noopener">
								{credit.title}
							</a>
						</span>
						<span>
							<a className={link} href={credit.license.url} rel="license noopener">
								{credit.license.name}
							</a>
						</span>
					</li>
				))}
			</ul>
		</>
	);
}
