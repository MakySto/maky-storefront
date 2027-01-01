import { Car } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { getLocaleFromChannel } from "@/config/locale";
import type { GenerationChoice } from "@/lib/catalog-content/generation-choice";
import type { VehiclePicture } from "@/lib/vehicle-media/released";
import { VehiclePhoto } from "@/ui/components/catalog/vehicle-photo";
import { BODY_LABEL_KEYS } from "@/ui/components/vehicle/candidate-label";

/**
 * The models of a make, each with its body and the years it was built, so that two of a similar name can be
 * told apart before the click. Every link is in the HTML and none is prefetched: a make has up to 47 models
 * and a visitor opens one. The picture is the newest generation's: it says what the model looks like, and the
 * years beside it cover all of them.
 */
export async function ModelTiles({
	channel,
	models,
}: {
	channel: string;
	models: readonly {
		id: string;
		href: string;
		name: string;
		facts: Pick<GenerationChoice, "from" | "to" | "body"> | null;
		/** Once one model has a picture, every tile keeps the same place for it. */
		picture?: VehiclePicture | null;
	}[];
}) {
	if (models.length === 0) return null;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "fitment" });
	const pictured = models.some(({ picture }) => picture);
	const sign = (
		<span className="text-text-tertiary flex h-full items-center justify-center">
			<Car className="size-10" strokeWidth={1.25} aria-hidden />
		</span>
	);
	return (
		<section className="mt-6 sm:mt-8">
			<h2 className="text-text-primary text-xl leading-tight font-bold tracking-[-0.02em] sm:text-2xl">
				{t("selector.chooseModel")}
			</h2>
			<ul className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
				{models.map(({ id, href, name, facts, picture }, index) => (
					<li key={id} className="min-w-0">
						<Link
							href={href}
							prefetch={false}
							className="border-border-default bg-surface-card hover:border-brand focus-visible:ring-brand flex h-full min-h-16 flex-col overflow-hidden rounded-lg border transition-[border-color,box-shadow] hover:shadow-md focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
						>
							{pictured ? (
								<span className="bg-surface-muted block aspect-3/2 w-full shrink-0 overflow-hidden">
									{picture ? (
										<VehiclePhoto
											picture={picture}
											sizes="(min-width: 1280px) 330px, (min-width: 768px) 33vw, 50vw"
											// The first tiles are in view when the page opens, on a phone too.
											loading={index < 4 ? "eager" : "lazy"}
											className="aspect-auto h-full rounded-none"
											fallback={sign}
										/>
									) : (
										sign
									)}
								</span>
							) : null}
							<span className="flex min-w-0 flex-1 flex-col px-3.5 py-3 sm:px-5 sm:py-4">
								<span className="text-category-heading text-base leading-tight font-bold tracking-[-0.02em] wrap-anywhere sm:text-lg">
									{name}
								</span>
								{facts ? (
									<span className="text-text-secondary mt-1 text-sm leading-snug tabular-nums">
										{facts.body ? <span className="block">{t(BODY_LABEL_KEYS[facts.body])}</span> : null}
										<span className="block">
											{facts.to === null
												? t("yearFromOnly", { from: facts.from })
												: t("yearRange", { from: facts.from, to: facts.to })}
										</span>
									</span>
								) : null}
							</span>
						</Link>
					</li>
				))}
			</ul>
		</section>
	);
}
