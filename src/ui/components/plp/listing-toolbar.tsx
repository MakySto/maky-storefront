"use client";

import { useState } from "react";
import { ArrowDownUpIcon, ChevronDownIcon, SlidersHorizontalIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
	Sheet,
	SheetCloseButton,
	SheetContent,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@/ui/components/ui/sheet";
import { ListingViewSwitch } from "@/ui/components/listing/listing-view-switch";
import type { ActiveFilter, SortOption } from "./filter-bar";
import { ListingFilterPanel, type ListingFilterPanelProps } from "./listing-filter-panel";
import { editListingFilters } from "./listing-filter-params";

const SORTS: readonly {
	value: SortOption;
	key: "featured" | "newest" | "priceLowToHigh" | "priceHighToLow";
}[] = [
	{ value: "featured", key: "featured" },
	{ value: "newest", key: "newest" },
	{ value: "price_asc", key: "priceLowToHigh" },
	{ value: "price_desc", key: "priceHighToLow" },
];

/** What the server says about ordering and narrowing by the buyers' ratings, where it can do both. */
export interface ListingRatings {
	/** The name of the order in the select. */
	readonly sort: string;
	/** The heading of the filter and its one option. */
	readonly filter: string;
	readonly fourUp: string;
	/** How the order in force, or the filter in force, counts. */
	readonly note: string | null;
}

/** Mounted with the dialog. Dismissal discards its draft, applying navigates at most once. */
function MobileFilters({ panel, close }: { panel: ListingFilterPanelProps; close: () => void }) {
	const t = useTranslations("plp");
	const [draft, setDraft] = useState(panel.query);
	const cleared = editListingFilters(draft, { type: "clear" });
	return (
		<>
			<SheetHeader className="border-border-default justify-between border-b px-5 py-3">
				<SheetTitle className="text-text-primary flex items-center gap-2 text-base font-bold tracking-tight">
					<SlidersHorizontalIcon className="text-brand size-5 shrink-0" aria-hidden />
					{t("filterTitle")}
				</SheetTitle>
				<SheetCloseButton className="p-3" />
			</SheetHeader>
			<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">
				<ListingFilterPanel
					{...panel}
					onNavigate={close}
					query={draft}
					onChange={setDraft}
					hideSpecCounts={panel.hideSpecCounts || draft !== panel.query}
				/>
			</div>
			<div className="border-border-default flex shrink-0 items-center gap-3 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
				{draft !== cleared && (
					<button
						type="button"
						onClick={() => setDraft(cleared)}
						className="text-brand hover:text-brand-strong focus-visible:ring-ring min-h-11 max-w-[42%] rounded-xs px-1 text-sm font-semibold hover:underline focus-visible:ring-2"
					>
						{t("clearAll")}
					</button>
				)}
				<button
					type="button"
					onClick={() => {
						panel.onChange(draft);
						close();
					}}
					className="bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-ring min-h-12 flex-1 rounded-sm px-3 py-2 text-sm font-bold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2"
				>
					{t("showResults")}
				</button>
			</div>
		</>
	);
}

const chipClass =
	"border-brand/25 bg-surface-accent text-brand-strong hover:border-brand focus-visible:ring-ring inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border py-1 pr-2.5 pl-3.5 text-left text-[0.8125rem] font-semibold transition-colors focus-visible:ring-2 sm:min-h-9";

/** One native select across breakpoints. On phones the chosen order has its own removable chip. */
export function ListingToolbar({
	resultCount,
	pending = false,
	sortValue,
	onSortChange,
	activeFilters,
	onRemoveFilter,
	panel,
	ratings = null,
	ratingsNotice,
}: {
	resultCount: number;
	pending?: boolean;
	sortValue: SortOption;
	onSortChange: (value: SortOption) => void;
	activeFilters: readonly ActiveFilter[];
	onRemoveFilter: (key: string, value: string) => void;
	panel: ListingFilterPanelProps | null;
	ratings?: ListingRatings | null;
	ratingsNotice?: string;
}) {
	const t = useTranslations("plp");
	const tCommon = useTranslations("common");
	const [open, setOpen] = useState(false);
	const sorts = [
		...SORTS.map((sort) => ({ value: sort.value, label: t(sort.key) })),
		...(ratings ? [{ value: "rating" as const, label: ratings.sort }] : []),
	];
	const activeSort = sortValue !== "featured" && sorts.find((sort) => sort.value === sortValue);

	return (
		<div className="mb-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<p
					className="text-text-primary before:bg-brand flex items-center gap-2 text-sm font-bold tracking-tight tabular-nums before:hidden before:h-0.5 before:w-5 before:rounded-full sm:text-lg sm:before:block"
					aria-live="polite"
					aria-atomic="true"
				>
					{pending ? tCommon("loading") : t("productCount", { count: resultCount })}
				</p>

				<div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-between">
					{panel && (
						<Sheet open={open} onOpenChange={setOpen}>
							<SheetTrigger asChild>
								<button
									type="button"
									className="border-brand/40 bg-surface-card text-brand-strong hover:border-brand focus-visible:ring-ring inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-sm border px-3 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-hidden lg:hidden"
								>
									<SlidersHorizontalIcon className="size-4" aria-hidden />
									{tCommon("filters")}
									{activeFilters.length > 0 && (
										<span className="bg-brand text-brand-text flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-bold tabular-nums">
											{activeFilters.length}
										</span>
									)}
								</button>
							</SheetTrigger>
							<SheetContent
								side="left"
								aria-describedby={undefined}
								className="bg-surface-card flex h-dvh w-[90vw] max-w-sm flex-col gap-0 p-0"
							>
								<MobileFilters key={panel.query} panel={panel} close={() => setOpen(false)} />
							</SheetContent>
						</Sheet>
					)}

					<ListingViewSwitch className="inline-flex" />

					<label className="relative flex min-w-0 items-center gap-2">
						<span className="text-text-secondary hidden text-sm md:inline">{tCommon("sortBy")}</span>
						<span className="border-border-default bg-surface-card text-text-primary hover:border-brand focus-within:ring-ring relative flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-sm border px-3 text-sm font-semibold transition-colors focus-within:ring-2 sm:p-0">
							<ArrowDownUpIcon className="size-4 shrink-0 sm:hidden" aria-hidden />
							<span className="hidden min-[23rem]:inline sm:hidden" aria-hidden>
								{t("sort")}
							</span>
							<select
								value={sortValue}
								onChange={(event) => onSortChange(event.target.value as SortOption)}
								aria-label={tCommon("sortBy")}
								className="absolute inset-0 h-full w-full cursor-pointer appearance-none rounded-sm border-0 bg-transparent py-0 text-base opacity-0 focus:outline-hidden sm:static sm:h-[2.625rem] sm:w-auto sm:max-w-full sm:pr-9 sm:pl-3.5 sm:text-sm sm:opacity-100"
							>
								{sorts.map((sort) => (
									<option key={sort.value} value={sort.value}>
										{sort.label}
									</option>
								))}
							</select>
							<ChevronDownIcon
								className="text-brand pointer-events-none absolute top-1/2 right-3 hidden size-4 -translate-y-1/2 sm:block"
								aria-hidden
							/>
						</span>
					</label>
				</div>
			</div>

			{(activeFilters.length > 0 || activeSort) && (
				<ul
					className={activeFilters.length ? "mt-3 flex flex-wrap items-center gap-2" : "mt-3 flex sm:hidden"}
					aria-label={t("activeFilters")}
				>
					{activeSort && (
						<li className="max-w-full sm:hidden">
							<button
								type="button"
								className={chipClass}
								onClick={() => onSortChange("featured")}
								aria-label={t("removeFilter", { value: activeSort.label })}
							>
								<ArrowDownUpIcon className="size-3.5 shrink-0" aria-hidden />
								{activeSort.label}
								<XIcon className="size-3.5 shrink-0" aria-hidden />
							</button>
						</li>
					)}
					{activeFilters.map((filter) => (
						<li className="max-w-full" key={`${filter.key}-${filter.value}`}>
							<button
								type="button"
								onClick={() => onRemoveFilter(filter.key, filter.value)}
								aria-label={t("removeFilter", { value: filter.value })}
								className={chipClass}
							>
								<span className="min-w-0 wrap-anywhere">
									<span className="text-text-secondary font-medium">{filter.label}: </span>
									{filter.value}
								</span>
								<XIcon className="size-3.5 shrink-0" aria-hidden />
							</button>
						</li>
					))}
					{panel && activeFilters.length > 1 && (
						<li>
							<button
								type="button"
								className="text-brand hover:text-brand-strong focus-visible:ring-ring min-h-11 rounded-xs px-2 text-[0.8125rem] font-semibold underline underline-offset-4 focus-visible:ring-2 sm:min-h-9"
								onClick={() => panel.onChange(editListingFilters(panel.query, { type: "clear" }))}
							>
								{t("clearAllFilters")}
							</button>
						</li>
					)}
				</ul>
			)}
			{(ratings?.note ?? ratingsNotice) && (
				<p className="text-text-secondary mt-3 text-[0.8125rem]">{ratings?.note ?? ratingsNotice}</p>
			)}
		</div>
	);
}
