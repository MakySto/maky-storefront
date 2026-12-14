"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

/**
 * The `nav` landmark of a breadcrumb trail, named in the page's language.
 *
 * A client component on purpose: it takes its locale from `NextIntlClientProvider`, which the market layout binds to the
 * market, where a server component asking for translations without a locale can come out in Slovak
 * (`i18n/locale-binding.test.ts`). The trail itself stays server-rendered and arrives as `children`.
 */
export function BreadcrumbNav({ className, children }: { className?: string; children: ReactNode }) {
	const tCommon = useTranslations("common");
	return (
		<nav aria-label={tCommon("breadcrumb")} className={className}>
			{children}
		</nav>
	);
}
