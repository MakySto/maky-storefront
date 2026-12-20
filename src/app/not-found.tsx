import "./globals.css";
import { brandConfig } from "@/config/brand";
import {
	NOT_FOUND_DEFAULT_BLOCK,
	NOT_FOUND_MARKET_ATTRIBUTE,
	NOT_FOUND_MARKET_CSS,
	NOT_FOUND_MARKET_SCRIPT,
	NOT_FOUND_MARKETS,
} from "@/lib/not-found-markets";
import { NotFoundMarketMarker } from "@/ui/components/not-found-market-marker";
import { LazyNotFoundBlock as NotFoundBlock } from "@/ui/components/lazy-not-found-block";

/**
 * The static 404: what every proxy rewrite to `/_not-found` shows.
 *
 * Two kinds of address arrive here. One has no market in it (/wishlist, /admin.php,
 * /does.not.exist) and gets the English block, which is the honest answer for a URL with no
 * market. The other has one: the existence gate found no product, category or page at
 * `/de/gibt-es-nicht`, and it has to rewrite here and not to a route under `[channel]`, because
 * only a fully static route keeps the rewrite's 404 status (`src/proxy.ts`). Until 2026-11-27
 * that customer read the same English page with no logo and a link to `/`; now the page carries
 * a block per market and the address picks one (`src/lib/not-found-markets.ts`). An in-app
 * `notFound()` still renders `[channel]/(main)/not-found.tsx`, inside the market's layout.
 *
 * The "Browse Products" link that used to sit here pointed at `/products`, which
 * this very proxy 404s — `products` is not a market. A 404 page whose own link
 * 404s is a poor apology, and there is no market-neutral catalogue URL to replace
 * it with, so it is gone rather than guessed.
 *
 * This file sits at the app root, ABOVE both root layouts, because that is the only place
 * Next will use for a URL that matched no route at all — put it inside a group and the
 * unmatched-URL case falls back to Next's own built-in "404: This page could not be found",
 * which is neither branded nor styled. Measured on a real build; nothing else reveals it.
 *
 * Having no layout, it must bring its own stylesheet (the `globals.css` import above) —
 * otherwise the page is correct and completely unstyled. It must NOT bring its own `<html>`:
 * Next wraps this file in a minimal document of its own, and rendering a second one nests
 * `<html>` inside `<body>`, which only works because the HTML parser hoists the attributes
 * back out. That wrapper is why the document itself has no `lang`: each block states its own,
 * and the inline script sets the document's once it knows the market.
 *
 * `<title>` is an element rather than a `metadata` export for the same reason — no layout
 * means nothing merges a metadata object here, and React hoists the element into `<head>`.
 * No robots meta: Next already emits `noindex` for this route, and a second one is just a
 * duplicate tag saying the same thing.
 *
 * Known and accepted: without JavaScript the wrapper carries no `lang` and the English block is
 * the one shown. Giving the document a real one on the server means not using Next's
 * unmatched-URL route at all, which would mean a crawlable `/404` URL.
 */
export default function NotFound() {
	return (
		<>
			<title>{brandConfig.siteName}</title>
			<style dangerouslySetInnerHTML={{ __html: NOT_FOUND_MARKET_CSS }} />
			{/* Before the blocks, so the market is known before any of them is painted. */}
			<script dangerouslySetInnerHTML={{ __html: NOT_FOUND_MARKET_SCRIPT }} />
			<NotFoundMarketMarker
				attribute={NOT_FOUND_MARKET_ATTRIBUTE}
				locales={Object.fromEntries(NOT_FOUND_MARKETS.map(({ market, locale }) => [market, locale]))}
			/>

			<NotFoundBlock
				block={NOT_FOUND_DEFAULT_BLOCK}
				lang="en"
				title="Page Not Found"
				description="The page you're looking for doesn't exist or has been moved."
				homeLabel="Go Home"
				homeHref="/"
			/>

			{NOT_FOUND_MARKETS.map((entry) => (
				<NotFoundBlock
					key={entry.market}
					block={entry.market}
					lang={entry.locale}
					title={entry.title}
					description={entry.description}
					homeLabel={entry.homeLabel}
					homeHref={entry.homeHref}
					products={{ label: entry.productsLabel, href: entry.productsHref }}
					search={{
						action: entry.searchAction,
						label: entry.searchLabel,
						ariaLabel: entry.searchAriaLabel,
						placeholder: entry.searchPlaceholder,
					}}
				/>
			))}
		</>
	);
}
