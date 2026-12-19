"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useId, useRef, useState, useEffect, type ReactNode } from "react";

/** Leave the entire model directory in the HTML. Controls move only the list, by whole cards. */
export function TyreFamilyRail({
	heading,
	previous,
	next,
	children,
}: {
	heading: ReactNode;
	previous: string;
	next: string;
	children?: ReactNode;
}) {
	const id = useId();
	const row = useRef<HTMLUListElement>(null);
	const [edges, setEdges] = useState({ start: true, end: false });

	useEffect(() => {
		const list = row.current;
		if (!list) return;
		const measure = () => {
			const start = list.scrollLeft <= 1;
			const end = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
			setEdges((old) => (old.start === start && old.end === end ? old : { start, end }));
		};
		measure();
		const resize = new ResizeObserver(measure);
		resize.observe(list);
		list.addEventListener("scroll", measure, { passive: true });
		return () => {
			list.removeEventListener("scroll", measure);
			resize.disconnect();
		};
	}, [children]);

	function move(direction: number) {
		const list = row.current;
		const item = list?.firstElementChild;
		if (!list || !item) return;
		const step = item.clientWidth + parseFloat(getComputedStyle(list).columnGap);
		const page = Math.max(1, Math.floor((list.clientWidth + 1) / step));
		list.scrollBy({
			left: direction * page * step,
			behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
		});
	}
	return (
		<>
			<div className="flex items-start justify-between gap-2 sm:items-center">
				{heading}
				<div className="flex shrink-0 gap-1">
					{[previous, next].map((label, index) => {
						const Icon = index ? ChevronRight : ChevronLeft;
						return (
							<button
								type="button"
								key={label}
								aria-controls={id}
								aria-label={label}
								disabled={!children || (index ? edges.end : edges.start)}
								onClick={() => move(index ? 1 : -1)}
								className="border-border-default bg-surface-card text-brand hover:enabled:border-brand focus-visible:ring-brand grid size-11 place-items-center rounded-full border transition-colors focus-visible:ring-2 disabled:opacity-40"
							>
								<Icon className="size-5" aria-hidden />
							</button>
						);
					})}
				</div>
			</div>
			<ul
				id={id}
				ref={row}
				aria-labelledby="tyre-family-directory"
				className="relative -mx-4 mt-3 flex min-h-[9rem] snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 pb-2 [scrollbar-width:thin] sm:mx-0 sm:scroll-px-0 sm:px-0"
			>
				{children ?? <li className="bg-surface-muted h-[8.5rem] w-full rounded-sm" />}
			</ul>
		</>
	);
}
