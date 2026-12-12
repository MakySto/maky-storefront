"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

/** Two rows on a wide screen (six to a row), six on a phone. */
export const MAKE_INDEX_VISIBLE = 12;

/**
 * The list of makes under a category listing, folded to its first two rows until the shopper asks for the rest.
 *
 * Every link is in the HTML from the start, the folded ones `hidden`: a crawler and a page without JavaScript read
 * the whole list, and the 60-odd makes no longer push the article and the shop's promises a screen further down.
 */
export function MakeIndexList({
	makes,
	showAllLabel,
	showLessLabel,
}: {
	makes: readonly { key: string; href: string; name: string }[];
	showAllLabel: string;
	showLessLabel: string;
}) {
	const [open, setOpen] = useState(false);
	const listId = useId();
	const folds = makes.length > MAKE_INDEX_VISIBLE;
	return (
		<>
			<ul id={listId} className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
				{makes.map((make, index) => (
					<li key={make.key} className={cn(folds && !open && index >= MAKE_INDEX_VISIBLE && "hidden")}>
						{/* No prefetch: 60+ makes, each prefetched as ~5 requests the moment the list
						    scrolls into view — about 300 origin requests per listing view for pages a
						    visitor opens one of, if any. */}
						<Link
							href={make.href}
							prefetch={false}
							className="border-border-default hover:border-action-primary bg-surface-primary text-text-primary flex h-full items-center rounded-lg border px-3 py-2 text-sm font-medium break-words transition-colors"
						>
							{make.name}
						</Link>
					</li>
				))}
			</ul>
			{folds ? (
				<button
					type="button"
					aria-expanded={open}
					aria-controls={listId}
					onClick={() => setOpen((value) => !value)}
					className="text-text-link hover:text-text-link-hover focus-visible:ring-ring mt-4 inline-flex items-center gap-1.5 rounded-xs text-sm font-semibold underline decoration-1 underline-offset-2 focus-visible:ring-2 focus-visible:outline-hidden"
				>
					{open ? showLessLabel : showAllLabel}
					<ChevronDown
						className={cn("h-4 w-4 transition-transform", open && "rotate-180")}
						aria-hidden="true"
					/>
				</button>
			) : null}
		</>
	);
}
