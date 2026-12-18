"use client";

import { useTranslations } from "next-intl";

/** Like TyreChoiceLine this reads the market provider even when the cart page renders on the server. */
export function CartVariant({
	details,
	name,
}: {
	details: ReadonlyArray<{ name: string; value: string }>;
	name: string | null;
}) {
	const t = useTranslations("cart");
	if (!details.length && !name) return null;
	return (
		<p className="text-text-secondary mt-1.5 text-sm">
			{details.length
				? details.map((d) => t("variantAttribute", { name: d.name, value: d.value })).join(" · ")
				: t("variantLabel", { variant: name ?? "" })}
		</p>
	);
}
