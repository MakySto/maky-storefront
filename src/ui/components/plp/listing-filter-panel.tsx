"use client";

import { Suspense, use, useId, useState } from "react";
import Link from "next/link";
import {
	CheckIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	SearchIcon,
	SlidersHorizontalIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { parseBrandParam } from "@/lib/listing/facet-params";
import { cn } from "@/lib/utils";
import { editListingFilters, type FilterEdit } from "./listing-filter-params";
import type { PriceFilter } from "./price-ranges";
import type { SubcategoryChip } from "./subcategory-nav";

/**
 * One parameter filter over the car's own sets (material, shape, colour, length, load): its URL parameter, its title
 * and its values with the number of sets each leaves. Offered by the server only where every set states the fact.
 */
export interface SpecFilterGroup {
	readonly param: string;
	readonly title: string;
	readonly options: readonly { value: string; label: string; count: number; selected: boolean }[];
}

export interface ListingFilterPanelProps {
	categoryLinks?: readonly (SubcategoryChip & { count?: number })[] | null;
	allLabel?: string;
	priceRanges: PriceFilter["ranges"];
	deferredPrices?: Promise<PriceFilter | null>;
	brands?: readonly { slug: string; name: string; count: number }[];
	volumes?: readonly { value: string; label: string; count: number }[];
	specFilters?: readonly SpecFilterGroup[];
	/** "4 stars and more", where the server can narrow the whole listing by it. */
	rating?: { readonly title: string; readonly label: string } | null;
	query: string;
	onChange: (query: string) => void;
	activeCount: number;
	/** In the sheet the header belongs to the dialog. Category links navigate immediately. */
	onNavigate?: () => void;
	/** The server counts for specs depend on other selections. A draft can invalidate them. */
	hideSpecCounts?: boolean;
}

const BRAND_SEARCH_FROM = 7;
const BRAND_PREVIEW_COUNT = 5;

export function ListingFilterPanel({
	categoryLinks,
	allLabel,
	priceRanges,
	deferredPrices,
	brands = [],
	volumes = [],
	specFilters = [],
	rating = null,
	query,
	onChange,
	activeCount,
	onNavigate,
	hideSpecCounts = false,
}: ListingFilterPanelProps) {
	const t = useTranslations("plp");
	const tCommon = useTranslations("common");
	const [brandQuery, setBrandQuery] = useState("");
	const [allBrands, setAllBrands] = useState(false);
	const brandList = useId();
	const params = new URLSearchParams(query);
	const selectedBrands = parseBrandParam(params.get("brand"));
	// Show the most common makers first and keep every selection visible when collapsed.
	const search = brandQuery.trim().toLocaleLowerCase();
	const preview =
		brands.length >= BRAND_SEARCH_FROM
			? brands.filter((brand, index) => index < BRAND_PREVIEW_COUNT || selectedBrands.includes(brand.slug))
			: brands;
	const shownBrands = search
		? brands.filter((brand) => brand.name.toLocaleLowerCase().includes(search))
		: allBrands
			? brands
			: preview;
	const edit = (change: FilterEdit) => onChange(editListingFilters(query, change));

	// Category links leave the current shelf. Keep them visually distinct from filters.
	const categories = categoryLinks?.length ? (
		<FilterSection title={t("category")}>
			<ul>
				{categoryLinks.map((link) => (
					<li key={link.id}>
						<Link
							href={link.href}
							onNavigate={onNavigate}
							aria-current={link.current ? "page" : undefined}
							className={cn(
								"group focus-visible:ring-ring flex min-h-11 items-center gap-2 rounded-sm px-2 py-1.5 text-sm transition-colors focus-visible:ring-2 focus-visible:outline-hidden lg:min-h-9",
								link.current
									? "text-brand-strong bg-surface-accent font-semibold"
									: "text-text-secondary hover:bg-surface-secondary hover:text-text-primary",
							)}
						>
							<span className="min-w-0 flex-1 wrap-anywhere">{link.label ?? allLabel}</span>
							{typeof link.count === "number" && <Count value={link.count} />}
							<ChevronRightIcon className="text-brand size-3.5 shrink-0" aria-hidden />
						</Link>
					</li>
				))}
			</ul>
		</FilterSection>
	) : null;

	return (
		<div className="text-text-primary">
			{!onNavigate && (
				<>
					<div className="border-border-default bg-surface-card sticky top-0 z-10 flex min-h-16 flex-wrap items-center justify-between gap-x-2 border-b py-3">
						<h2 className="flex items-center gap-2 text-base font-bold tracking-tight">
							<SlidersHorizontalIcon className="text-brand size-[1.125rem] shrink-0" aria-hidden />
							{tCommon("filters")}
							{activeCount > 0 && (
								<span className="bg-brand text-brand-text flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs tabular-nums">
									{activeCount}
								</span>
							)}
						</h2>
						{activeCount > 0 && (
							<button
								type="button"
								onClick={() => edit({ type: "clear" })}
								className="text-brand hover:text-brand-strong focus-visible:ring-ring min-h-8 rounded-xs text-[0.8125rem] font-semibold transition-colors hover:underline focus-visible:ring-2"
							>
								{t("clearAll")}
							</button>
						)}
					</div>
					{categories}
				</>
			)}

			{volumes.length > 0 && (
				<FilterSection title={t("volume")}>
					<ul>
						{volumes.map((volume) => {
							const checked = params.get("volume") === volume.value;
							return (
								<FilterOption
									key={volume.value}
									label={volume.label}
									count={volume.count}
									checked={checked}
									onToggle={() => edit({ type: "set", key: "volume", value: checked ? null : volume.value })}
								/>
							);
						})}
					</ul>
				</FilterSection>
			)}

			{specFilters.map((group) => (
				<FilterSection key={group.param} title={group.title}>
					<ul>
						{group.options.map((option) => {
							const checked = params.get(group.param)?.trim() === option.value;
							return (
								<FilterOption
									key={option.value}
									label={option.label}
									count={hideSpecCounts ? undefined : option.count}
									checked={checked}
									onToggle={() =>
										edit({ type: "set", key: group.param, value: checked ? null : option.value })
									}
								/>
							);
						})}
					</ul>
				</FilterSection>
			))}

			{rating && (
				<FilterSection title={rating.title}>
					<ul>
						<FilterOption
							label={rating.label}
							checked={params.get("rating") === "4"}
							onToggle={() =>
								edit({ type: "set", key: "rating", value: params.get("rating") === "4" ? null : "4" })
							}
						/>
					</ul>
				</FilterSection>
			)}

			{brands.length > 0 && (
				<FilterSection title={t("brand")}>
					{brands.length >= BRAND_SEARCH_FROM && (
						<label className="relative mb-2 block">
							<span className="sr-only">{t("brandSearch")}</span>
							<SearchIcon
								className="text-text-tertiary pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
								aria-hidden
							/>
							<input
								type="search"
								value={brandQuery}
								onChange={(event) => setBrandQuery(event.target.value)}
								placeholder={t("brandSearch")}
								className="border-border-default bg-surface-primary placeholder:text-text-secondary focus:border-brand focus:ring-brand h-11 w-full rounded-sm border pr-3 pl-9 text-base focus:ring-1 focus:outline-hidden lg:text-sm"
							/>
						</label>
					)}
					{shownBrands.length ? (
						<ul id={brandList}>
							{shownBrands.map((brand) => (
								<FilterOption
									key={brand.slug}
									label={brand.name}
									count={brand.count}
									checked={selectedBrands.includes(brand.slug)}
									onToggle={() => edit({ type: "brand", slug: brand.slug })}
								/>
							))}
						</ul>
					) : (
						<p role="status" className="text-text-secondary px-2 py-3 text-sm">
							{tCommon("noResults")}
						</p>
					)}
					{!search && preview.length < brands.length && (
						<button
							type="button"
							aria-controls={brandList}
							aria-expanded={allBrands}
							onClick={() => setAllBrands(!allBrands)}
							className="text-brand hover:text-brand-strong focus-visible:ring-ring flex min-h-11 items-center gap-1.5 rounded-xs px-2 text-[0.8125rem] font-semibold focus-visible:ring-2 lg:min-h-9"
						>
							{allBrands ? tCommon("showLess") : `${tCommon("showMore")} (${brands.length - preview.length})`}
							<ChevronDownIcon className={cn("size-3.5", allBrands && "rotate-180")} aria-hidden />
						</button>
					)}
				</FilterSection>
			)}

			<Suspense
				fallback={
					<div role="status" className="text-text-secondary py-4 text-sm">
						{tCommon("loading")}
					</div>
				}
			>
				<PriceSection
					priceRanges={priceRanges}
					deferredPrices={deferredPrices}
					selectedPriceRange={params.get("price") || null}
					edit={edit}
				/>
			</Suspense>
			{onNavigate && categories}
		</div>
	);
}

function PriceSection({
	priceRanges: ready,
	deferredPrices,
	selectedPriceRange,
	edit,
}: Pick<ListingFilterPanelProps, "priceRanges" | "deferredPrices"> & {
	selectedPriceRange: string | null;
	edit: (change: FilterEdit) => void;
}) {
	const t = useTranslations("plp");
	const priceGroup = useId();
	const priceRanges = deferredPrices ? use(deferredPrices)?.ranges : ready;
	if (!priceRanges?.length) return null;
	return (
		<FilterSection title={t("price")}>
			<fieldset>
				<legend className="sr-only">{t("priceRange")}</legend>
				{[{ label: t("anyPrice"), value: null }, ...priceRanges].map((range) => {
					const checked = selectedPriceRange === range.value;
					return (
						<label
							key={range.value ?? "any"}
							className={cn(
								"focus-within:ring-ring flex min-h-11 cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm tabular-nums transition-colors has-focus-visible:ring-2 lg:min-h-9",
								checked
									? "text-brand-strong bg-surface-accent font-semibold"
									: "text-text-secondary hover:bg-surface-secondary",
							)}
						>
							<input
								type="radio"
								name={priceGroup}
								checked={checked}
								onChange={() => edit({ type: "set", key: "price", value: range.value })}
								className="border-text-tertiary text-brand accent-brand focus:ring-ring size-[1.125rem] shrink-0"
							/>
							{range.label}
						</label>
					);
				})}
			</fieldset>
		</FilterSection>
	);
}

function Count({ value }: { value: number }) {
	return (
		<span className="text-text-secondary min-w-5 shrink-0 text-right text-xs font-medium tabular-nums">
			{value}
		</span>
	);
}

function FilterOption({
	label,
	count,
	checked,
	onToggle,
}: {
	label: string;
	count?: number;
	checked: boolean;
	onToggle: () => void;
}) {
	return (
		<li>
			<button
				type="button"
				role="checkbox"
				aria-checked={checked}
				onClick={onToggle}
				className={cn(
					"focus-visible:ring-ring flex min-h-11 w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-hidden lg:min-h-9",
					checked
						? "text-brand-strong bg-surface-accent font-semibold"
						: "text-text-secondary hover:bg-surface-secondary hover:text-text-primary",
				)}
			>
				<span
					aria-hidden
					className={cn(
						"flex size-[1.125rem] shrink-0 items-center justify-center rounded-[0.25rem] border transition-colors",
						checked ? "border-brand bg-brand text-brand-text" : "border-text-tertiary bg-surface-card",
					)}
				>
					{checked && <CheckIcon className="size-3" strokeWidth={3} />}
				</span>
				<span className="min-w-0 flex-1 wrap-anywhere tabular-nums">{label}</span>
				{count !== undefined && <Count value={count} />}
			</button>
		</li>
	);
}

function FilterSection({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<details open className="group/section border-border-subtle border-b py-2 last:border-b-0">
			<summary className="focus-visible:ring-ring flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-sm px-1 text-[0.9375rem] font-bold focus-visible:ring-2 focus-visible:outline-hidden lg:min-h-10 [&::-webkit-details-marker]:hidden">
				{title}
				<ChevronDownIcon
					className="text-text-secondary size-4 transition-transform duration-200 group-open/section:rotate-180 motion-reduce:transition-none"
					strokeWidth={2.25}
					aria-hidden
				/>
			</summary>
			<div className="pb-2">{children}</div>
		</details>
	);
}
