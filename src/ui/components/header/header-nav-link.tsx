"use client";
import { beginCatalogueNavigation } from "@/ui/components/shared/catalogue-fallback";

import { useCurrentNavigation } from "./current-navigation";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { cn } from "@/lib/utils";

/**
 * One link of the desktop category row, underlined in brand brown while its category is open.
 */
export function HeaderNavLink({
	href,
	children,
	className,
}: {
	href: string;
	children: React.ReactNode;
	className?: string;
}) {
	const current = useCurrentNavigation(href);

	return (
		<LinkWithChannel
			href={href}
			onNavigate={() => beginCatalogueNavigation("category")}
			aria-current={current}
			className={cn(
				"relative flex h-full items-center px-2 text-sm font-semibold tracking-[-0.012em] whitespace-nowrap transition-colors xl:px-3 xl:text-[0.9375rem]",
				"after:bg-brand after:absolute after:inset-x-2 after:bottom-0 after:h-[3px] after:origin-left after:scale-x-0 after:rounded-full after:transition-transform after:duration-200 motion-reduce:after:transition-none xl:after:inset-x-3",
				"hover:text-brand hover:after:scale-x-100",
				// The focus ring drawn INSIDE the link: the category row clips at its own height
				// (`NavOverflowRow`), and the global ring, 2px outside the box, lost its top and bottom.
				"focus-visible:-outline-offset-2",
				current ? "text-brand after:scale-x-100" : "text-text-primary",
				className,
			)}
		>
			{children}
		</LinkWithChannel>
	);
}
