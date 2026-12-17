"use client";

import { type ComponentProps } from "react";
import { BookOpenIcon, ChevronRightIcon, TagsIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { CategoryIcon } from "@/ui/components/shared/category-icons";

const secondaryIcons: Readonly<Record<string, typeof TagsIcon | undefined>> = {
	brands: TagsIcon,
	advice: BookOpenIcon,
};

/**
 * The same destination in the desktop dropdown and the phone sheet.
 * Forward Radix's item props and ref to the link for keyboard navigation.
 */
export function MenuDestination({
	itemKey,
	href,
	label,
	className,
	...props
}: Omit<ComponentProps<typeof LinkWithChannel>, "children"> & { itemKey: string; label: string }) {
	// Public /sk/… and rewritten /sk-eur/categories/… share the same last segment.
	const pathname = usePathname();
	const segment = href.split("/").filter(Boolean).at(-1);
	const current = Boolean(segment) && pathname.split("/").filter(Boolean).at(-1) === segment;
	const SecondaryIcon = secondaryIcons[itemKey];

	return (
		<LinkWithChannel
			{...props}
			href={href}
			aria-current={current ? "page" : undefined}
			className={cn(
				className,
				"group/item text-text-primary hover:bg-surface-secondary hover:text-brand focus:bg-surface-secondary focus:text-brand focus-visible:ring-ring flex min-w-0 cursor-pointer items-center rounded-sm px-3 py-2 leading-snug font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset",
				SecondaryIcon
					? "min-h-11 justify-center gap-2 text-sm"
					: "min-h-14 gap-3 text-base tracking-[-0.015em]",
				current && "bg-surface-muted text-brand font-bold",
			)}
		>
			{SecondaryIcon ? (
				<SecondaryIcon className="text-brand size-5 shrink-0" strokeWidth={1.8} aria-hidden />
			) : (
				<CategoryIcon categoryKey={itemKey} className="text-brand h-8 w-10 shrink-0" />
			)}
			<span className={cn("min-w-0 [overflow-wrap:anywhere]", !SecondaryIcon && "flex-1")}>{label}</span>
			{!SecondaryIcon && (
				<ChevronRightIcon
					aria-hidden
					className={cn(
						"group-hover/item:text-brand group-focus/item:text-brand size-4 shrink-0 motion-safe:transition-transform motion-safe:group-hover/item:translate-x-0.5",
						current ? "text-brand" : "text-text-tertiary",
					)}
				/>
			)}
		</LinkWithChannel>
	);
}
