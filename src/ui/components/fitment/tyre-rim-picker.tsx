"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { CircleHelp, ChevronDown, Search, X, Ruler } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/ui/components/ui/input";
import { TYRE_HEADING, TyreSizeLinks, type TyreWidthGroup } from "./tyre-size-links";

/** Narrow the page's already verified links. A different rim must never match by width and profile alone. */
export function filterRimSizes(groups: TyreWidthGroup[], query: string): TyreWidthGroup[] {
	const term = query
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[\s/-]/g, "");
	if (!term) return groups;
	return groups.flatMap((group) => {
		const sizes = group.sizes.filter(({ label }) => {
			const compact = label.toLowerCase().replace(/[\s/]/g, "");
			return compact.startsWith(term) || compact.replace("r", "").startsWith(term);
		});
		return sizes.length ? [{ ...group, sizes }] : [];
	});
}

interface RimPickerProps {
	groups: TyreWidthGroup[];
	labels: {
		search: string;
		example: string;
		width: string;
		how: string;
		guide: ReactNode;
		sizes: string;
		clear: string;
		all: string;
		empty: string;
	};
	children?: ReactNode;
}

/**
 * Filtering is local to this rim. Neither typing nor choosing a width saves a tyre to the garage.
 * All size links are present in the initial HTML; the server decides what each market can open.
 */
export function TyreRimPicker({ groups, labels, children }: RimPickerProps) {
	const [query, setQuery] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const id = useId();
	const results = useRef<HTMLDivElement>(null);
	const visible = filterRimSizes(groups, query);
	const count = visible.reduce((n, group) => n + group.sizes.length, 0);
	const selected = groups.find(({ width }) => String(width) === query.trim())?.width;

	function narrow(value: string) {
		// When the desktop filters have stuck below the header, changing the width must also
		// reveal the matching row. Otherwise the shortened list can leave the footer in view.
		if (results.current && results.current.getBoundingClientRect().top < 0) {
			results.current.scrollIntoView({ block: "start" });
		}
		setQuery(value);
	}

	function clear() {
		narrow("");
		input.current?.focus();
	}

	return (
		<div
			className="grid items-start gap-5 py-4 sm:py-6 lg:grid-cols-[18.5rem_minmax(0,1fr)] lg:gap-8 lg:py-6 xl:grid-cols-[20rem_minmax(0,1fr)]"
			data-testid="tyre-rim-picker"
		>
			<div className="border-border-default bg-surface-card rounded-md border p-4 shadow-xs lg:sticky lg:top-[calc(var(--header-offset)+1.25rem)] lg:max-h-[calc(100dvh-var(--header-offset)-2.5rem)] lg:overflow-y-auto lg:p-5">
				<label
					htmlFor={id}
					className="text-text-primary flex items-center gap-2 text-lg leading-tight font-extrabold tracking-[-0.02em]"
				>
					<Ruler aria-hidden className="text-brand size-5 shrink-0" />
					{labels.search}
				</label>
				<div className="mt-3 flex gap-2 max-[374px]:flex-col">
					<div className="relative min-w-0 flex-1">
						<Search
							className="text-text-secondary pointer-events-none absolute top-1/2 left-3 size-[1.125rem] -translate-y-1/2"
							aria-hidden
						/>
						<Input
							ref={input}
							type="search"
							id={id}
							value={query}
							placeholder={labels.example}
							autoComplete="off"
							spellCheck={false}
							onChange={(event) => narrow(event.target.value)}
							onKeyDown={(event) => {
								if (event.nativeEvent.isComposing) return;
								if (event.key === "Escape" && query) clear();
								if (event.key === "Enter" && query.trim() && count === 1 && visible[0].sizes[0].href) {
									event.preventDefault();
									results.current?.querySelector<HTMLAnchorElement>("dd a")?.click();
								}
							}}
							className={cn(
								"bg-surface-primary border-border-default focus-visible:ring-cta focus-visible:border-cta h-12 rounded-sm pl-10 tabular-nums md:text-base [&::-webkit-search-cancel-button]:hidden",
								query && "pr-11",
							)}
						/>
						{query && (
							<button
								type="button"
								className="text-text-secondary hover:text-text-primary absolute top-0 right-0 inline-flex h-12 w-11 items-center justify-center rounded-sm"
								onClick={clear}
								aria-label={labels.clear}
							>
								<X className="size-4" aria-hidden />
							</button>
						)}
					</div>
					<select
						className="border-border-default bg-surface-card focus:border-cta focus:ring-cta h-12 w-28 rounded-sm pl-3 font-semibold tabular-nums max-[374px]:w-full lg:hidden"
						aria-label={labels.width}
						value={selected ?? ""}
						onChange={(event) => narrow(event.target.value)}
					>
						<option value="">{labels.width}</option>
						{groups.map(({ width }) => (
							<option key={width} value={width}>
								{width} mm
							</option>
						))}
					</select>
				</div>
				<fieldset className="mt-5 hidden min-w-0 lg:block">
					<legend className="text-text-secondary text-sm font-semibold">{labels.width} (mm)</legend>
					<div className="mt-2 grid grid-cols-5 gap-1.5">
						{groups.map(({ width, heading }) => (
							<button
								key={width}
								type="button"
								aria-pressed={selected === width}
								aria-label={heading}
								className={cn(
									"min-h-11 rounded-xs border text-sm font-semibold tabular-nums transition-colors",
									selected === width
										? "border-cta bg-cta text-cta-text"
										: "border-border-default hover:border-cta hover:text-cta",
								)}
								onClick={() => narrow(selected === width ? "" : String(width))}
							>
								{width}
							</button>
						))}
					</div>
				</fieldset>
				<details className="group border-border-subtle mt-3 -mb-2 lg:mt-5 lg:border-t lg:pt-2">
					<summary className="text-brand flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
						<CircleHelp className="size-4 shrink-0" aria-hidden />
						{labels.how}
						<ChevronDown className="ml-auto size-4 shrink-0 group-open:rotate-180" aria-hidden />
					</summary>
					<div className="pb-3">{labels.guide}</div>
				</details>
			</div>
			<div ref={results} className="min-w-0 scroll-mt-[calc(var(--header-offset)+1rem)]">
				{!query.trim() && children}
				<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
					<h2 className={TYRE_HEADING}>
						<span role="status" aria-atomic="true">
							{labels.sizes}{" "}
							<span className="bg-copper-50 text-brand ml-1 inline-block rounded-xs px-2 py-1 align-middle text-sm font-bold tabular-nums">
								{count}
							</span>
						</span>
					</h2>
					{query.trim() && (
						<button
							type="button"
							onClick={clear}
							className="text-brand inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline-offset-4 hover:underline"
						>
							{labels.all}
						</button>
					)}
				</div>
				{count ? (
					<TyreSizeLinks groups={visible} />
				) : (
					<p className="bg-surface-card border-border-default text-text-secondary rounded-md border p-6 text-center">
						{labels.empty}
					</p>
				)}
			</div>
		</div>
	);
}
