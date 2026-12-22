import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { getLocaleFromChannel } from "@/config/locale";
import type { GenerationChoice } from "@/lib/catalog-content/generation-choice";
import { BODY_LABEL_KEYS } from "@/ui/components/vehicle/candidate-label";

/**
 * The models of a make, each with its body and the years it was built, so that two of a similar name can be
 * told apart before the click. Every link is in the HTML and none is prefetched: a make has up to 47 models
 * and a visitor opens one.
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
	}[];
}) {
	if (models.length === 0) return null;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "fitment" });
	return (
		<section className="mt-6 sm:mt-8">
			<h2 className="text-text-primary text-xl leading-tight font-bold tracking-[-0.02em] sm:text-2xl">
				{t("selector.chooseModel")}
			</h2>
			<ul className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
				{models.map(({ id, href, name, facts }) => (
					<li key={id} className="min-w-0">
						<Link
							href={href}
							prefetch={false}
							className="border-border-default bg-surface-card hover:border-brand focus-visible:ring-brand flex h-full min-h-16 flex-col rounded-lg border px-3.5 py-3 transition-[border-color,box-shadow] hover:shadow-md focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden sm:px-5 sm:py-4"
						>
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
						</Link>
					</li>
				))}
			</ul>
		</section>
	);
}
