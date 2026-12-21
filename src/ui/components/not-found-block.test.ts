import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import {
	NOT_FOUND_BLOCK_ATTRIBUTE,
	NOT_FOUND_DEFAULT_BLOCK,
	NOT_FOUND_MARKETS,
} from "@/lib/not-found-markets";
import { NotFoundBlock } from "./not-found-block";

it.each(NOT_FOUND_MARKETS)("prerenders the correct recovery links in $market", (entry) => {
	const html = renderToStaticMarkup(
		createElement(NotFoundBlock, {
			block: entry.market,
			lang: entry.locale,
			title: entry.title,
			description: entry.description,
			homeLabel: entry.homeLabel,
			homeHref: entry.homeHref,
			products: { label: entry.productsLabel, href: entry.productsHref },
			search: {
				action: entry.searchAction,
				label: entry.searchLabel,
				ariaLabel: entry.searchAriaLabel,
				placeholder: entry.searchPlaceholder,
			},
		}),
	);
	expect(html).toContain(`${NOT_FOUND_BLOCK_ATTRIBUTE}="${entry.market}"`);
	expect(html).toContain(`lang="${entry.locale}"`);
	expect(html).toContain(`href="${entry.homeHref}"`);
	expect(html).toContain(`href="${entry.productsHref}"`);
	expect(html).toContain(`action="${entry.searchAction}"`);
	expect(html).toContain('name="query"');
	expect(html).toContain("logo-deer.webp");
});

it("does not guess a market for a missing address without a locale", () => {
	const html = renderToStaticMarkup(
		createElement(NotFoundBlock, {
			block: NOT_FOUND_DEFAULT_BLOCK,
			lang: "en",
			homeLabel: "Home",
			homeHref: "/",
			title: "Page Not Found",
			description: "Missing",
		}),
	);
	expect(html).toContain('href="/"');
	expect(html).not.toContain("<form");
	expect(html.match(/<a /g)).toHaveLength(2);
});
