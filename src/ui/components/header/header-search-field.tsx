"use client";
import { beginCatalogueNavigation } from "@/ui/components/shared/catalogue-fallback";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { ArrowRight, ArrowUpRight, Car, Package, Search, X } from "lucide-react";
import { catalogueTitle } from "@/lib/listing/catalogue-title";
import { matchCategoryShortcuts, type ShortcutCandidate } from "@/lib/search/category-shortcuts";
import { CategoryIcon } from "@/ui/components/shared/category-icons";

import { requestSuggestions, type Suggestion } from "./search-suggestions";

interface Shelf extends ShortcutCandidate {
	key: string;
	href: string;
}
interface Props {
	channel: string;
	locale: string;
	action: string;
	shelves: Shelf[];
	labels: Record<"input" | "search" | "example" | "clear" | "products" | "categories", string>;
}

/** Never block the GET form on suggestions. An answer only belongs to the words that produced it. */
function useSuggestions(channel: string, query: string, session: number, immediate: boolean) {
	const [answer, setAnswer] = useState<{ key: string; session: number; products: Suggestion[] }>();
	const key =
		query.length >= 3 && query.length <= 64 ? new URLSearchParams({ channel, q: query }).toString() : "";
	useEffect(() => {
		if (!key) return;
		return requestSuggestions(key, immediate, (products) => setAnswer({ key, session, products }));
	}, [key, session, immediate]);
	return answer?.key === key && answer.session === session ? answer.products : [];
}

export function HeaderSearchField({ channel, locale, action, shelves, labels }: Props) {
	const router = useRouter();
	const [searching, startSearch] = useTransition();
	const listId = useId();
	const input = useRef<HTMLInputElement>(null);
	const [open, setOpen] = useState(false);
	const [{ value, immediate }, setValue] = useState({ value: "", immediate: false });
	const [composing, setComposing] = useState(false);
	const [highlight, setActive] = useState(-1);
	const query = value.trim();
	const categories =
		!open || composing ? [] : query ? matchCategoryShortcuts(query, shelves, locale) : shelves;
	// Do not replay a suggestion for the previous car after the shopper changes vehicles.
	const [session, setSession] = useState(0);
	const results = useSuggestions(channel, open && !composing ? query : "", session, immediate);
	const rack = shelves.find((shelf) => shelf.key === "roofRacks");
	const vehicles = rack ? results.filter((item) => item.kind === "vehicle") : [];
	const products = results.filter((item) => item.kind !== "vehicle");
	const count = categories.length + vehicles.length + products.length;
	const expanded = open && count > 0;
	// A refreshed result can have fewer options than the cached one.
	const active = highlight < count ? highlight : -1;
	const itemId = (i: number) => listId + "-" + i;
	const close = () => {
		setOpen(false);
		setSession((previous) => previous + 1);
		setActive(-1);
	};
	const change = (next: string) => {
		// Pasting a complete name or SKU does not need the typing pause.
		setValue({ value: next, immediate: next.length > value.length + 1 });
		setActive(-1);
		setOpen(true);
	};
	// The header survives client navigation. Dismiss the keyboard and old
	// suggestions on the initiating action, without clearing a later search.
	function leaveSearch() {
		close();
		input.current?.blur();
		setValue({ value: "", immediate: false });
	}
	function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
		if (composing || e.nativeEvent.isComposing) return;
		if (e.key === "Escape" && open) {
			e.preventDefault();
			e.stopPropagation();
			close();
		} else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			setOpen(true);
			if (!count) return;
			const step = e.key === "ArrowDown" ? 1 : -1;
			const next = active < 0 && step === -1 ? count - 1 : (active + count + step) % count;
			setActive(next);
			document.getElementById(itemId(next))?.scrollIntoView({ block: "nearest" });
		} else if (e.key === "Enter" && expanded && active >= 0) {
			const selected = document.getElementById(itemId(active));
			if (!selected) return;
			e.preventDefault();
			selected.click();
		}
	}

	const option = (item: Suggestion | Shelf, index: number) => {
		const { lead, detail } = catalogueTitle(item.label);
		return (
			<Link
				key={item.href}
				id={itemId(index)}
				href={item.href}
				role="option"
				aria-selected={index === active}
				tabIndex={-1}
				onMouseDown={(e) => e.preventDefault()}
				prefetch={false}
				onNavigate={() => {
					if (index < categories.length) beginCatalogueNavigation("category");
					else if (index >= categories.length + vehicles.length) beginCatalogueNavigation("product");
					leaveSearch();
				}}
				className="text-text-primary hover:bg-surface-primary aria-selected:bg-surface-muted flex min-h-12 min-w-0 items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm font-medium transition-colors sm:text-[0.9375rem]"
			>
				<span
					className="text-brand bg-surface-primary flex size-9 shrink-0 items-center justify-center rounded-xs"
					aria-hidden
				>
					{"key" in item ? (
						<CategoryIcon categoryKey={item.key} className="h-6 w-[1.875rem]" />
					) : item.kind === "vehicle" ? (
						<Car className="size-5" strokeWidth={1.75} />
					) : (
						<Package className="size-5" strokeWidth={1.75} />
					)}
				</span>
				<span className="min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]">
					<span className="line-clamp-2 font-semibold">{lead}</span>
					{detail && (
						<span className="text-text-secondary mt-0.5 line-clamp-2 text-[0.8125rem] font-normal first-letter:uppercase">
							<span className="sr-only"> – </span>
							{detail}
						</span>
					)}
				</span>
				<ArrowUpRight aria-hidden className="text-text-tertiary size-4 shrink-0" />
			</Link>
		);
	};

	return (
		<form
			action={action}
			method="get"
			role="search"
			aria-busy={searching}
			onSubmit={(event) => {
				if (event.defaultPrevented) return;
				event.preventDefault();
				const term = new FormData(event.currentTarget).get("query");
				if (composing || typeof term !== "string" || !term.trim()) return;
				beginCatalogueNavigation("search");
				startSearch(() => router.push(action + "?" + new URLSearchParams({ query: term })));
				leaveSearch();
			}}
			className="group @container relative w-full max-w-3xl min-w-0"
			onBlur={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget)) close();
			}}
		>
			<div className="border-border-default bg-surface-primary hover:border-border-strong focus-within:border-brand focus-within:ring-brand/20 focus-within:bg-surface-card flex h-12 items-center rounded-md border pl-3 transition-colors focus-within:ring-4 sm:pl-4">
				<Search
					className="text-text-secondary group-focus-within:text-brand mr-2.5 size-5 shrink-0"
					strokeWidth={1.8}
					aria-hidden
				/>
				<label className="relative min-w-0 flex-1">
					<span className="sr-only">{labels.input}</span>
					<input
						ref={input}
						type="search"
						role="combobox"
						aria-expanded={expanded}
						aria-controls={expanded ? listId : undefined}
						aria-autocomplete="list"
						aria-activedescendant={expanded && active >= 0 ? itemId(active) : undefined}
						name="query"
						pattern=".*\S.*"
						placeholder={labels.input}
						autoComplete="off"
						enterKeyHint="search"
						required
						value={value}
						onFocus={() => setOpen(true)}
						onClick={() => setOpen(true)}
						onCompositionStart={() => setComposing(true)}
						onCompositionEnd={() => setComposing(false)}
						onChange={(e) => change(e.currentTarget.value)}
						onKeyDown={handleKeyDown}
						className="text-text-primary peer h-11 w-full min-w-0 appearance-none border-0 bg-transparent p-0 text-base placeholder:text-transparent focus:border-0 focus:ring-0 focus:outline-hidden [&::-webkit-search-cancel-button]:hidden"
					/>
					<span
						className="text-text-secondary pointer-events-none absolute inset-0 hidden items-center truncate text-[0.9375rem] peer-placeholder-shown:flex"
						aria-hidden
					>
						<span className="@min-[17rem]:hidden">{labels.search}</span>
						<span className="hidden @min-[17rem]:block @min-[43rem]:hidden">{labels.input}</span>
						<span className="hidden @min-[43rem]:block">{labels.example}</span>
					</span>
				</label>
				{value && (
					<button
						type="button"
						aria-label={labels.clear}
						onClick={() => {
							change("");
							input.current?.focus();
						}}
						className="text-text-secondary hover:text-brand focus-visible:ring-ring flex size-11 shrink-0 items-center justify-center rounded-sm focus-visible:ring-2"
					>
						<X aria-hidden className="size-[1.125rem]" />
					</button>
				)}
				<button
					type="submit"
					aria-label={labels.search}
					className="bg-brand hover:bg-brand-strong text-action-primary-text focus-visible:ring-ring mr-1 ml-1 flex h-10 min-w-11 shrink-0 items-center justify-center gap-2 rounded-sm px-3 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden motion-safe:group-aria-busy:animate-pulse @min-[25rem]:px-5"
				>
					<span className="hidden @min-[25rem]:inline">{labels.search}</span>
					<ArrowRight className="size-[1.125rem]" aria-hidden />
				</button>
			</div>
			{expanded && (
				<div
					role="listbox"
					id={listId}
					aria-label={labels.input}
					className="bg-surface-card border-border-default absolute inset-x-0 top-full z-[var(--z-dropdown)] mt-2 max-h-[min(48dvh,26rem)] overflow-y-auto overscroll-contain rounded-md border p-2 shadow-xl"
				>
					{categories.length > 0 && (
						<div role="group" aria-label={labels.categories}>
							<p aria-hidden className="text-brand px-2 pt-2 pb-1 text-xs font-bold tracking-wider uppercase">
								{labels.categories}
							</p>
							<div className="grid @min-[32rem]:grid-cols-2">{categories.map(option)}</div>
						</div>
					)}
					{rack && vehicles.length > 0 && (
						<div role="group" aria-label={rack.label}>
							<p aria-hidden className="text-brand px-2 pt-2 pb-1 text-xs font-bold tracking-wider uppercase">
								{rack.label}
							</p>
							{vehicles.map((item, i) => option(item, categories.length + i))}
						</div>
					)}
					{products.length > 0 && (
						<div role="group" aria-label={labels.products}>
							<p aria-hidden className="text-brand px-2 pt-2 pb-1 text-xs font-bold tracking-wider uppercase">
								{labels.products}
							</p>
							{products.map((item, i) => option(item, categories.length + vehicles.length + i))}
						</div>
					)}
				</div>
			)}
		</form>
	);
}
