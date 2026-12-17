"use client";

import { ChevronDownIcon, LayoutGridIcon } from "lucide-react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/ui/components/ui/dropdown-menu";
import { MenuDestination } from "./menu-destination";

export type CategoryMenuItem = {
	readonly key: string;
	readonly href: string;
	readonly label: string;
};

/** The item label also drives Radix's type-ahead navigation. */
function destination(item: CategoryMenuItem) {
	return (
		<DropdownMenuItem key={item.key} textValue={item.label} asChild>
			<MenuDestination itemKey={item.key} label={item.label} href={item.href} />
		</DropdownMenuItem>
	);
}

/** Localized destinations are resolved on the server in HeaderNavRow. */
export function AllCategoriesTrigger({
	label,
	items,
	links = [],
}: {
	label: string;
	items: readonly CategoryMenuItem[];
	/** Secondary destinations stay available here even when they no longer fit in the row. */
	links?: readonly CategoryMenuItem[];
}) {
	return (
		<DropdownMenu modal={false}>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					className="group bg-brand hover:bg-brand-strong data-[state=open]:bg-brand-strong text-brand-text focus-visible:ring-ring inline-flex h-11 shrink-0 items-center gap-2.5 rounded-sm pr-3 pl-3.5 text-sm font-semibold shadow-sm transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden xl:min-w-[12.5rem] xl:text-[0.9375rem]"
				>
					<LayoutGridIcon className="size-[1.125rem]" aria-hidden />
					<span className="flex-1 text-left">{label}</span>
					<ChevronDownIcon
						className="size-4 opacity-90 duration-200 group-data-[state=open]:rotate-180 motion-safe:transition-transform"
						aria-hidden
					/>
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align="start"
				sideOffset={10}
				collisionPadding={12}
				aria-label={label}
				className="border-border-default max-h-[var(--radix-dropdown-menu-content-available-height)] w-[23rem] max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-md p-2 shadow-xl"
			>
				{items.map(destination)}
				{links.length > 0 && (
					<div className="border-border-default mt-2 grid auto-cols-fr grid-flow-col gap-1 border-t pt-2">
						{links.map(destination)}
					</div>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
