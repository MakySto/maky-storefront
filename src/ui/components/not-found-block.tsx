import Link from "next/link";
import { Home, Search } from "lucide-react";
import { Logo } from "@/ui/components/shared/logo";

// Next includes the root 404 in the router tree of successful responses too.
// A single component reference plus labels replaces thirteen serialized trees.
// The actual 404 still prerenders every block, with no request-time translation.
const BUTTON_BASE =
	"inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

interface NotFoundBlockProps {
	/** The market, or `NOT_FOUND_DEFAULT_BLOCK`. */
	block: string;
	lang: string;
	title: string;
	description: string;
	homeLabel: string;
	homeHref: string;
	products?: { label: string; href: string };
	search?: { action: string; label: string; ariaLabel: string; placeholder: string };
}

export function NotFoundBlock({
	block,
	lang,
	title,
	description,
	homeLabel,
	homeHref,
	products,
	search,
}: NotFoundBlockProps) {
	return (
		<div data-maky-404={block} lang={lang}>
			<header className="border-border-default border-b">
				<div className="mx-auto flex max-w-5xl items-center px-4 py-3">
					<Link href={homeHref} className="flex min-w-0 items-center">
						<Logo />
					</Link>
				</div>
			</header>

			<div className="flex min-h-[60vh] flex-col items-center justify-center px-4 py-16">
				<div className="mx-auto w-full max-w-md text-center">
					<span className="bg-surface-muted text-text-secondary mb-4 inline-block rounded-full px-3 py-1 text-sm font-medium">
						404
					</span>

					<h1 className="text-text-primary mb-2 text-2xl font-bold tracking-tight">{title}</h1>

					<p className="text-text-secondary mb-8">{description}</p>

					{search && (
						<form action={search.action} method="get" role="search" className="relative mb-6 w-full">
							<label className="block">
								<span className="sr-only">{search.ariaLabel}</span>
								<input
									type="text"
									name="query"
									pattern=".*\S.*"
									placeholder={search.placeholder}
									autoComplete="off"
									required
									className="border-border-default bg-surface-card text-text-primary placeholder:text-text-tertiary hover:border-border-strong focus:border-brand focus:ring-brand h-11 w-full rounded-xs border py-2 pr-14 pl-4 text-left text-sm transition-colors focus:ring-1 focus:outline-hidden"
								/>
							</label>
							<button
								type="submit"
								aria-label={search.label}
								className="bg-surface-secondary text-text-secondary hover:bg-surface-muted hover:text-text-primary focus-visible:ring-ring rounded-2xs absolute inset-y-1 right-1 flex w-10 items-center justify-center transition-colors focus-visible:ring-2 focus-visible:outline-hidden"
							>
								<Search className="h-[1.125rem] w-[1.125rem]" aria-hidden />
							</button>
						</form>
					)}

					<div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
						{products && (
							<Link
								href={products.href}
								className={`${BUTTON_BASE} bg-action-primary text-action-primary-text hover:bg-action-primary-hover`}
							>
								<Search className="h-4 w-4" aria-hidden />
								{products.label}
							</Link>
						)}
						<Link
							href={homeHref}
							className={
								products
									? `${BUTTON_BASE} border-border-default bg-surface-primary text-text-primary hover:bg-surface-muted border`
									: `${BUTTON_BASE} bg-action-primary text-action-primary-text hover:bg-action-primary-hover`
							}
						>
							<Home className="h-4 w-4" aria-hidden />
							{homeLabel}
						</Link>
					</div>
				</div>
			</div>
		</div>
	);
}
