import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
	CHANNEL_MAP,
	FRIENDLY_SLUGS,
	SALEOR_SLUGS,
	COUNTRY_TO_MARKET,
	DEFAULT_MARKET,
	COOKIE_NAME,
	COOKIE_MAX_AGE,
	internalMarketPath,
	localizeMarketPath,
	marketHref,
} from "./lib/channel-map";
import { isKnownAbsentBrand } from "./lib/brands/stocked-slugs";
import { resolveLegacyProductSlug } from "./lib/product-redirects";
import { legacyRootRedirectTarget } from "./lib/legacy-root-redirects";
import { orderConfirmationHandoff } from "./lib/order-confirmation-handoff";
import { retiredImageWidthRedirect } from "./lib/retired-image-widths";
import { marketSlugRedirect, sameCfmProduct } from "./lib/market-slug-redirects";
import { marketLanguageCode } from "./config/market-language";
import { catalogRedirectTarget } from "./lib/catalog-content/redirects";
import { productRedirectTarget } from "./lib/catalog-content/product-redirects";
import { CATEGORY_ROUTE_PREFIX, isCategorySlug } from "./config/categories";
import {
	categoryBaseSlug,
	categoryRootServes,
	categorySegment,
	isLocalizedRootSegment,
	renamedCategoryTarget,
} from "./config/category-routes";
import { canonicalCatalogPath, categoryAliasTarget } from "./lib/catalog-content/category-aliases";
import { isVehiclePageGateEnabled, preflightVehiclePage } from "./lib/catalog-content/vehicle-page-preflight";
import { keepLiveCategoriesFresh } from "./lib/live-categories";
import { PUBLIC_ASSET_PATHS, METADATA_ROUTE_PATHS } from "./lib/routing.generated";
import { isMarketLive, liveMarkets, PREVIEW_MARKET_ROBOTS_HEADER } from "./lib/market-state";
import { isRouteMissingInMarket, marketHasRoute, routePolicyFor } from "./lib/route-policy";
import {
	CMS_PREVIEW_CACHE_CONTROL,
	CMS_PREVIEW_ROBOTS_HEADER,
	hasCmsPreviewCookies,
} from "./lib/cms/preview-cookies";
import {
	classifyRoute,
	gateEnabledFor,
	isGateEnabled,
	lookupExistence,
	lookupTranslatedProduct,
	normalizePathname,
	saleorUnwell,
} from "./lib/route-existence";
import { HTML_LIMITED_BOTS } from "./config/html-limited-bots.js";
import { saleorQueueShedding } from "./lib/saleor-traffic";
import {
	describePreflight,
	isBotPreflightEnabled,
	logSkippedPreflight,
	preflightProductOutcome,
} from "./lib/bot-preflight";

/**
 * First path segments that are legitimately not a market.
 *
 * Enumerated from `src/app/`, not from memory: `/checkout` and `/checkout/complete`
 * are the only real market-less pages. `api` and `_next` are also excluded by the
 * matcher below; they are repeated here so that a future edit to the matcher cannot
 * silently 404 them. Certbot uses the dns-cloudflare and nginx authenticators, not
 * webroot, so the ACME path does not depend on this app — but it costs nothing to
 * keep it safe.
 *
 * What is NOT in this list any more: "anything containing a dot". See the matcher.
 *
 * `sitemaps` holds the sitemap shards the index at `/sitemap.xml` names
 * (`/sitemaps/sk-products-1.xml`). Their route answers a real 404 for any name it does not
 * serve, so reserving the segment opens nothing.
 *
 * `feeds` holds the product feeds Merchant Center fetches (`/feeds/google-sk.xml.gz`), under the same
 * rule: a name that is not a known market's feed is a real 404.
 *
 * `vehicle-media` holds the approved vehicle pictures (`/vehicle-media/sk/<file>`), under the same rule: a file
 * the current list does not allow in that market is a real 404.
 */
const RESERVED_FIRST_SEGMENTS = new Set([
	"checkout",
	"api",
	"_next",
	".well-known",
	"sitemaps",
	"feeds",
	"vehicle-media",
]);

/**
 * Detect the best market for a visitor based on cookie, geo, or language.
 *
 * ── Every source is filtered through `isMarketLive` ──────────────────────────
 *
 * A preview market is a direct-access QA surface, not a destination we send
 * people to. Without this filter a visitor from Germany opening
 * `https://maky.store/` would be redirected into `/de` the moment that channel
 * exists in Saleor — an unfinished storefront with no catalogue, no translated
 * legal pages and no working payment, chosen for them automatically.
 *
 * That covers all three inputs, including the cookie: visiting `/de` directly
 * persists `maky-market=de`, so without the filter one QA visit would pin that
 * browser to the preview market for a year.
 *
 * Reaching `/de` by typing it stays fully supported — see the rewrite branch,
 * which serves it with `X-Robots-Tag: noindex`.
 */
function detectMarket(request: NextRequest): string {
	// Priority 1: Persisted cookie
	const cookie = request.cookies.get(COOKIE_NAME)?.value;
	if (cookie && FRIENDLY_SLUGS.has(cookie) && isMarketLive(cookie)) return cookie;

	// Priority 2: Cloudflare geo header
	const cfCountry = request.headers.get("CF-IPCountry");
	const geoMarket = cfCountry ? COUNTRY_TO_MARKET[cfCountry] : undefined;
	if (geoMarket && isMarketLive(geoMarket)) {
		return geoMarket;
	}

	// Priority 3: Accept-Language
	const acceptLang = request.headers.get("Accept-Language") || "";
	const langMap: Record<string, string> = {
		sk: "sk",
		cs: "cz",
		de: "de",
		pl: "pl",
		hu: "hu",
		it: "it",
		fr: "fr",
		es: "es",
		ro: "ro",
	};
	for (const [lang, market] of Object.entries(langMap)) {
		if (acceptLang.toLowerCase().includes(lang) && isMarketLive(market)) return market;
	}

	// DEFAULT_MARKET is `sk`, which is in the default live set. If somebody ever
	// takes it out of MAKY_LIVE_MARKETS, fall back to whatever is live rather
	// than redirecting the root at a noindex storefront.
	return isMarketLive(DEFAULT_MARKET) ? DEFAULT_MARKET : liveMarkets()[0] ?? DEFAULT_MARKET;
}

/**
 * The market URL a retired product slug moved to — but only once it is really there.
 *
 * PUBLIC_MARKET_URL_V2: CFM owns the foreign market slug and publishes the old → new map.
 * The storefront must have this support deployed BEFORE the swap, and must not move anyone
 * before it: until CFM writes the new slug into Saleor, the OLD url is the one that serves the
 * product, and a redirect would take a working page away. So the answer is only "yes" when
 * the target resolves in that market's own language AND the product it resolves to is the one
 * the map names — Saleor's `externalReference` against CFM's `cfm_product_id`. Anything else
 * (absent, a different product, an upstream we could not reach) leaves the request alone.
 *
 * Returns the new slug, or null. One hop: the map is flattened when it is read.
 */
async function movedMarketSlug(market: string, slug: string): Promise<string | null> {
	const alias = marketSlugRedirect(market, slug);
	if (!alias) return null;

	const language = marketLanguageCode(market);
	const channel = CHANNEL_MAP[market]?.saleorSlug;
	if (!language || !channel) return null;

	const answer = await lookupTranslatedProduct(alias.newSlug, channel, language);
	if (answer.verdict !== "exists") return null;
	return sameCfmProduct(answer.externalReference, alias.cfmProductId) ? alias.newSlug : null;
}

/**
 * The product slug that replaces a retired one — but only once the change is really in Saleor.
 *
 * `product-redirects.ts` names old → new. The old address keeps serving until CFM has renamed or
 * folded the product, so a redirect needs both facts: the old slug is `absent` and the new one
 * `exists`. Anything else, including a Saleor that does not answer, leaves the request alone.
 */
async function retiredProductSlug(market: string, slug: string, channel: string): Promise<string | null> {
	const target = productRedirectTarget(market, slug);
	if (!target) return null;
	const [oldVerdict, newVerdict] = await Promise.all([
		lookupExistence("product", slug, channel),
		lookupExistence("product", target, channel),
	]);
	return oldVerdict === "absent" && newVerdict === "exists" ? target : null;
}

/**
 * A server action of a page with the withdrawal or the contact form, from a browser that has the market cookie.
 *
 * Next renders the whole page again when the answer to an action carries a cookie. For a customer
 * who was signed out while filling the form in, that page is the login, and for one whose contact form
 * was switched off meanwhile it is a page without a form: it would take the place of the form, of
 * everything written in it and of the choice to go on by hand.
 */
function isLongFormAction(request: NextRequest, market: string, rest: string): boolean {
	return (
		request.headers.has("next-action") &&
		request.cookies.get(COOKIE_NAME)?.value === market &&
		/^(odstupenie-od-zmluvy|kontakt|account\/orders\/[^/]+)\/?$/.test(rest)
	);
}

/**
 * Rewrite a friendly market slug onto its Saleor channel slug.
 *
 * Extracted so that the fail-open path below returns the *same* response the
 * success path does, rather than a second implementation that can drift from it.
 * Every market URL that this file does not claim for a redirect or a 404 ends up
 * here, and so does any request whose handling threw.
 */
function marketRewrite(
	request: NextRequest,
	market: string,
	gateVerdict: string | null,
	/**
	 * Path after the market to serve INSTEAD of the one that was requested, with no
	 * leading slash. Only the root-level category URLs use it: the public URL is
	 * `/sk/stresne-nosice`, the page file lives at `categories/[slug]`, and this is
	 * what bridges the two without moving the file or changing the visible URL.
	 */
	internalRest?: string,
): NextResponse {
	const config = CHANNEL_MAP[market];
	const rest = internalRest ?? request.nextUrl.pathname.split("/").filter(Boolean).slice(1).join("/");
	const url = request.nextUrl.clone();
	url.pathname = "/" + config.saleorSlug + (rest ? "/" + rest : "");

	const res = NextResponse.rewrite(url);
	if (gateVerdict) res.headers.set("x-maky-gate", gateVerdict);
	res.headers.set("x-channel", config.saleorSlug);
	res.headers.set("x-locale", config.locale);
	res.headers.set("x-market", market);
	res.headers.set("x-currency", config.currency);

	// A market that is not live yet must not be indexed — and this is the only
	// layer that can decide it per request.
	//
	// It started life in (main)/layout.tsx as `robots` metadata. That does not
	// work: generateMetadata has no request-time input, so under cacheComponents
	// it is evaluated once and baked into the prerendered shell. Measured
	// 2026-08-06 on a production build — with MAKY_LIVE_MARKETS="sk,cz" the
	// sitemap picked cz up on the next request while /cz went on serving the
	// `noindex` from build time. Same reason the 404 status has to live here.
	//
	// X-Robots-Tag is equivalent to the meta tag for Google and applies to every
	// response under the market, RSC payloads included.
	if (!isMarketLive(market)) {
		res.headers.set("x-robots-tag", PREVIEW_MARKET_ROBOTS_HEADER);
	}
	// Only a LIVE market becomes sticky. The cookie is a year-long persistent
	// preference, and it is read outside this file too — the checkout locale
	// fallback in src/checkout/lib/server/resolve-fallback-locale.ts uses it.
	// One QA visit to /de must not pin a browser to an unfinished market for a
	// year, nor quietly switch a real customer's checkout language. Navigating
	// inside a preview market still works: the market comes from the URL.
	if (isMarketLive(market) && !isLongFormAction(request, market, rest)) {
		res.cookies.set(COOKIE_NAME, market, {
			path: "/",
			maxAge: COOKIE_MAX_AGE,
			sameSite: "lax",
		});
	}
	// The reply capability is carried only in a fragment, invisible here.
	// Keep the isolated document private even when the market is indexable.
	if (normalizePathname("/" + rest) === "/kontakt/odpoved") {
		res.headers.set("x-robots-tag", "noindex, follow");
		res.headers.set("cache-control", "private, no-store");
		res.headers.set("referrer-policy", "no-referrer");
		if (process.env.NODE_ENV === "production") {
			res.headers.set(
				"content-security-policy",
				"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
			);
		}
	}
	return res;
}

/**
 * A CMS page (`o-nas`, `poradna` — a `cms` route in `route-policy.ts`) requested inside a CMS
 * draft preview session: BOTH Next's Draft Mode cookie and `maky-cms-preview` are present.
 *
 * `__fixtures__/provider-v3/preview-v1.md` requires the preview to work for all twelve
 * markets without opening any of them, so only for such a request the route-policy 404 below
 * steps aside and the page itself decides. It is a narrow door:
 *
 *   - exactly `/{market}/{cms-slug}` (plus Next's `.rsc` forms) — nothing below it, no other
 *     route, never the checkout;
 *   - cookie PRESENCE only; the page then needs Draft Mode to be genuinely on (Next checks
 *     its cookie against the build's secret) and the CMS to accept the token on every load,
 *     and without both it renders exactly what it would anyway — for a market outside the
 *     policy, a 404 body;
 *   - the response is `noindex, nofollow` and `private, no-store`, whatever the market;
 *   - nothing is enabled: the market stays not-live, no `maky-market` cookie is set for it,
 *     no link, sitemap entry or hreflang appears.
 *
 * Without both cookies nothing here changes.
 */
function isCmsPreviewPage(request: NextRequest): boolean {
	if (!hasCmsPreviewCookies(request.cookies)) return false;
	const normalized = normalizePathname(request.nextUrl.pathname).split("/").filter(Boolean);
	return (
		normalized.length === 2 &&
		FRIENDLY_SLUGS.has(normalized[0]) &&
		routePolicyFor(normalized[1])?.kind === "cms"
	);
}

/**
 * Note on the `x-channel` / `x-locale` / `x-market` / `x-currency` headers below:
 * they are set on the RESPONSE, and nothing in the app reads an `x-*` header off
 * the REQUEST (verified: the only request-header reads are the revalidate secret
 * and the rate limiter's forwarded-for). So there is no spoofing vector to strip.
 * If a component ever starts reading one, it must be stripped from the incoming
 * request first.
 */
async function route(request: NextRequest) {
	const retiredImageWidth = retiredImageWidthRedirect(request);
	if (retiredImageWidth) return retiredImageWidth;

	const { pathname } = request.nextUrl;
	const segments = pathname.split("/").filter(Boolean);
	const first = segments[0];

	// STATIC ASSETS AND ROOT METADATA ROUTES -> hands off.
	//
	// The matcher used to exclude every path containing a dot, which is how these
	// were kept safe. It also let /admin.php, /wp-login.php and /does.not.exist
	// skip the gate below and answer 200 + index,follow with a self-canonical, on a
	// domain whose entire legacy inventory is WordPress .php URLs. The matcher no
	// longer does that, so the real files have to be recognised here instead —
	// from a generated list, because /logo.svg is indistinguishable from a bogus
	// market prefix by shape alone.
	if (PUBLIC_ASSET_PATHS.has(pathname) || METADATA_ROUTE_PATHS.has(pathname)) {
		return NextResponse.next();
	}

	// ORDER CONFIRMATION -> the order id leaves the URL: 303 + HttpOnly cookie.
	//
	// `/checkout/complete?order=<id>` put the credential for the order into the URL of a
	// document that loads the tag manager, and from there into every page_view and consent
	// ping sent to GA4 and Google Ads, and into the referrer of the next page. Decided here,
	// before any page renders, for the same PPR reason the redirects below live here. See
	// src/lib/order-confirmation-handoff.ts.
	const handoff = orderConfirmationHandoff(request);
	if (handoff) return handoff;

	// ROOT: geo-detect -> redirect to /xx
	if (pathname === "/") {
		const market = detectMarket(request);
		const url = request.nextUrl.clone();
		url.pathname = "/" + market;
		const res = NextResponse.redirect(url);
		res.cookies.set(COOKIE_NAME, market, {
			path: "/",
			maxAge: COOKIE_MAX_AGE,
			sameSite: "lax",
		});
		return res;
	}

	// BLOCK direct access to Saleor slugs (e.g. /sk-eur -> redirect to /sk)
	if (first && SALEOR_SLUGS.has(first)) {
		const friendly = Object.entries(CHANNEL_MAP).find(([, c]) => c.saleorSlug === first)?.[0];
		if (friendly) {
			const rest = segments.slice(1).join("/");
			const url = request.nextUrl.clone();
			url.pathname = marketHref(first, rest ? "/" + rest : "");
			return NextResponse.redirect(url, 301);
		}
	}

	// Support emails use the same private path in every market. Keep the fragment
	// on that document and avoid a permanent redirect to a translated contact URL.
	if (first && FRIENDLY_SLUGS.has(first) && normalizePathname(pathname) === `/${first}/kontakt/odpoved`) {
		return marketRewrite(request, first, null);
	}

	// THE SET OF CATEGORY SLUGS IS LOADED FROM SALEOR -> keep it fresh, never wait for it.
	//
	// `isCategorySlug` below answers from the build's floor plus the categories the running server
	// has learned (`lib/live-categories.ts`), so a category created in Saleor gets its root URL
	// with no edit and no deploy. This only STARTS a refresh when the set is a minute old; the
	// request that starts it is answered from what is known now. Nothing on this path waits.
	if (first && FRIENDLY_SLUGS.has(first)) keepLiveCategoriesFresh();

	// A ROUTE UNDER THE MARKET'S OWN WORD -> the shared internal route.
	//
	// The physical App Router directories stay as they are (`cart`, `kontakt`, `doprava-a-platba`,
	// `znacky`, …) while shoppers and search engines see their market's word: `/sk/kosik`,
	// `/de/warenkorb`, `/de/versand-und-zahlung`, `/us/brands/thule` (`ROUTE_WORDS` in
	// `lib/channel-map.ts`). This runs before the existence gate; otherwise `/sk/kosik` is
	// indistinguishable from a product slug and can 404.
	//
	// The directory name in a market that has a word of its own is the OLD address: the cart's since
	// the cart was localised, the Slovak words abroad since 2026-11-27 (they were the only address
	// those pages had until then, and they are in Google's index and in the mails we have sent). It
	// answers one permanent redirect to the market's word and never a page.
	//
	// The decision uses the normalized pathname, while the redirect and the rewrite keep Next's
	// `.rsc` and `/_segments/…segment.rsc` suffixes for client navigation. Only for a route this
	// market has (`route-policy`): a word for a page the market does not serve is no address.
	if (first && FRIENDLY_SLUGS.has(first)) {
		const normalizedRest = "/" + normalizePathname(pathname).split("/").filter(Boolean).slice(1).join("/");
		const rawRest = "/" + segments.slice(1).join("/");

		const shown = localizeMarketPath(first, normalizedRest);
		if (shown !== normalizedRest && marketHasRoute(first, normalizedRest.split("/")[1]!)) {
			const url = request.nextUrl.clone();
			url.pathname = "/" + first + localizeMarketPath(first, rawRest);
			return NextResponse.redirect(url, 308);
		}

		const internal = internalMarketPath(first, normalizedRest);

		// A MAKER THIS MARKET DOES NOT SELL -> real 404.
		//
		// The page finds that out inside a Suspense boundary, after the status line: it answered 200
		// with an empty heading and `noindex` (audit 2026-11-27, D7). Decided here from the list the
		// server last counted for this channel (`lib/brands/stocked-slugs.ts`), with no upstream call.
		// A list this process has not counted yet is not an answer, and the page renders as before.
		const maker = /^\/znacky\/([^/]+)$/.exec(internal);
		if (maker && isKnownAbsentBrand(CHANNEL_MAP[first]!.saleorSlug, maker[1]!)) {
			const url = request.nextUrl.clone();
			url.pathname = "/_not-found";
			return NextResponse.rewrite(url, {
				status: 404,
				headers: { "x-robots-tag": "noindex", "x-maky-brand": "absent" },
			});
		}

		if (internal !== normalizedRest && marketHasRoute(first, internal.split("/")[1]!)) {
			return marketRewrite(request, first, null, internalMarketPath(first, rawRest).slice(1));
		}
	}

	// RETIRED PRODUCT URL: /{market}/products/{slug} -> /{market}/{slug}
	//
	// Issued here, at the edge, and not from the route file: the app router page
	// runs under PPR, so its shell is already flushed by the time a redirect()
	// could set a status — the response comes back 200, not 308. Proven on a
	// local production build before this moved up here.
	//
	// Only the DETAIL url redirects; /{market}/products is the product listing
	// and must keep rendering.
	if (first && FRIENDLY_SLUGS.has(first) && segments.length === 3 && segments[1] === "products") {
		const rootSlug = resolveLegacyProductSlug(segments[2]);
		// If that slug has also been replaced in this market, go to the replacement directly.
		// Two redirects for one click is the chain the contract forbids.
		const moved = await movedMarketSlug(first, rootSlug);
		const url = request.nextUrl.clone();
		url.pathname = "/" + first + "/" + (moved ?? rootSlug);
		return NextResponse.redirect(url, moved ? 301 : 308);
	}

	// RETIRED CATEGORY URL: /{market}/categories/{slug} -> /{market}/{slug}
	//
	// Same edge, same reason as the products redirect above: under PPR a redirect()
	// from the route file comes back 200, because the shell is flushed before it can
	// set a status. Proven once already by that migration; not re-litigated here.
	//
	// For EVERY category Saleor holds, not only the catalogue's: since 2026-10-06 the whole
	// set (`isCategorySlug`: the floor in src/config/categories.ts plus what the live category
	// list has loaded from Saleor) lives at the root. That condition is still load-bearing,
	// though. The root namespace is resolved from that set, and a category it does not know yet
	// — created in Saleor within the last minute, or refused because a product holds its slug —
	// has its `/categories/` URL as its real one, and redirecting it to a root that answers
	// "not found" would turn a working listing into a 404.
	//
	// Only the DETAIL url redirects; `/{market}/categories` has no page either way.
	//
	// Straight to the market's CANONICAL root, in one hop: `/cz/categories/stresne-nosice` goes
	// to `/cz/stresni-nosice`, not to `/cz/stresne-nosice` and from there onwards. The Czech
	// spelling under `/categories/` is accepted too, since it is what a link built from a
	// translated Saleor slug would produce — for the categories the table in
	// `config/category-routes.ts` maps. Slovakia is unchanged: its segment is the slug.
	if (first && FRIENDLY_SLUGS.has(first) && segments.length === 3 && segments[1] === CATEGORY_ROUTE_PREFIX) {
		const base = categoryBaseSlug(first, segments[2]);
		if (categoryRootServes(first, base)) {
			const url = request.nextUrl.clone();
			url.pathname = "/" + first + "/" + categorySegment(first, base);
			return NextResponse.redirect(url, 308);
		}
	}

	// A RENAMED CATEGORY ROOT -> the new root, 301, once Saleor really holds the new slug.
	//
	// The Kargo category had one slug for its first night and has another since 2026-10-30
	// (`config/category-routes.ts`). `renamedCategoryTarget` answers only when the live category list has the
	// new slug and no longer the old one, so shipping this before the rename in Saleor changes nothing.
	if (first && FRIENDLY_SLUGS.has(first) && segments.length >= 2) {
		const rest = normalizePathname(pathname).split("/").filter(Boolean).slice(1);
		const target = renamedCategoryTarget(first, rest);
		if (target) {
			const url = request.nextUrl.clone();
			url.pathname = "/" + first + target;
			return NextResponse.redirect(url, 301);
		}
	}

	// RETIRED VEHICLE PAGE: /{market}/{catalogue path} -> the page that replaced it, 301.
	//
	// CFM retires a vehicle page when its car turns out to be a different car: the products
	// move, the fitment tree drops the node, and the page stays in the content export with
	// its text — so without this it answers 200 with the not-found body. Same edge, and the
	// same PPR reason, as the two redirects above. 301 because CFM asked for 301.
	//
	// The table is data, keyed by CFM language: `lib/catalog-content/redirects.ts`. Decided
	// on the NORMALIZED path, so an in-app `.rsc` navigation onto a retired page is sent to
	// the plain replacement too, which the client router follows as a full navigation.
	if (first && FRIENDLY_SLUGS.has(first) && segments.length >= 2) {
		const rest = normalizePathname(pathname).split("/").filter(Boolean).slice(1);
		const target = catalogRedirectTarget(first, "/" + rest.join("/"));
		if (target) {
			const url = request.nextUrl.clone();
			// The table spells a replacement as the artifact does, the Slovak root included for a page that
			// has no text in this language yet (Legacy Kombi BH abroad); the market's spelling, in one hop.
			url.pathname = "/" + first + canonicalCatalogPath(first, target);
			return NextResponse.redirect(url, 301);
		}
	}

	// A CATEGORY URL SPELLED THE OTHER WAY: 301 to the market's canonical spelling.
	//
	// A foreign market's canonical root is localized (`/cz/stresni-nosice`, COMMERCE-2 M1) and
	// every link the storefront built before that pointed at the Slovak one. Those keep working
	// through this redirect, one hop, query kept — also for a page the catalogue itself still
	// publishes under the Slovak root abroad, which the route serves at the market's spelling
	// (`lib/catalog-content/category-aliases.ts`, `resolveVehiclePath`).
	//
	// After the retired-page redirect on purpose: a retired path spelled either way is sent to
	// its replacement directly rather than through the alias first. Same PPR reason as above
	// for doing it here at all.
	if (first && FRIENDLY_SLUGS.has(first) && segments.length >= 2) {
		const rest = normalizePathname(pathname).split("/").filter(Boolean).slice(1);
		const target = categoryAliasTarget(first, rest);
		if (target) {
			const url = request.nextUrl.clone();
			url.pathname = "/" + first + target;
			return NextResponse.redirect(url, 301);
		}
	}

	// A RETIRED PRODUCT ADDRESS -> the product that replaces it, 301, once it is really there.
	//
	// CFM renames some products and folds others into one (Kargo roof versions, 2026-10-30). The
	// table is `lib/catalog-content/product-redirects.ts`; `retiredProductSlug` redirects only after
	// Saleor says the old slug is gone and the new one exists, so shipping the table first is safe.
	// Decided on the NORMALIZED path, as the redirects around it. Slovakia is included: this is the
	// one product redirect it has.
	if (first && FRIENDLY_SLUGS.has(first)) {
		const decision = classifyRoute(first, normalizePathname(pathname).split("/").filter(Boolean));
		if (decision?.family === "product") {
			const replacement = await retiredProductSlug(first, decision.slug, decision.channel);
			if (replacement) {
				const url = request.nextUrl.clone();
				url.pathname = "/" + first + "/" + replacement;
				return NextResponse.redirect(url, 301);
			}
		}
	}

	// A MARKET SLUG CFM HAS REPLACED -> ONE permanent redirect, and not a moment early.
	//
	// The public URL of a foreign market's product is authored in CFM (PUBLIC_MARKET_URL_V2).
	// When CFM allocates a new one it publishes old → new, and the old URL must keep working
	// until the new slug is actually in Saleor — the swap is a separate step, and this
	// storefront has to be ready before it, not after. `movedMarketSlug` is what enforces
	// "ready, but not early": it redirects only when the new slug resolves in this market and
	// belongs to the same CFM product.
	//
	// Whether a path is a product URL at all is `classifyRoute`'s answer, not a second set of
	// rules here — so a localized category root, the cart word, `/products`, `/search` and the
	// legal pages are excluded by the same logic the existence gate uses. Slovakia never
	// enters: its slug is the base row and CFM sends no SK entries.
	//
	// Decided on the NORMALIZED path so an in-app `.rsc` navigation is sent to the plain
	// replacement, which the client router then follows as a full navigation.
	if (first && FRIENDLY_SLUGS.has(first) && first !== DEFAULT_MARKET) {
		const decision = classifyRoute(first, normalizePathname(pathname).split("/").filter(Boolean));
		if (decision?.family === "product") {
			const moved = await movedMarketSlug(first, decision.slug);
			if (moved) {
				const url = request.nextUrl.clone();
				url.pathname = "/" + first + "/" + moved;
				return NextResponse.redirect(url, 301);
			}
		}
	}

	// A ROUTE THAT EXISTS, BUT NOT IN THIS MARKET -> real 404.
	//
	// The seven Slovak legal pages and the two CMS pages are `sk` only: each calls
	// notFound() for another channel. But `export const metadata` on them has no
	// such branch, so /de/kontakt answered HTTP 200 with a fully indexable Slovak
	// <head> over a 404-ed body. Selling into Germany on Slovak terms is a
	// compliance problem before it is an SEO one.
	//
	// Decided from the route policy, so it costs no upstream call and ships ahead
	// of the resource-existence gate. A market gains these the moment it has its
	// own translated set — see docs/design/market-launch-checklist.md.
	//
	// Except for a CMS page inside a CMS preview session — see `isCmsPreviewPage`.
	const cmsPreview = isCmsPreviewPage(request);
	if (
		first &&
		FRIENDLY_SLUGS.has(first) &&
		segments[1] &&
		isRouteMissingInMarket(first, segments[1]) &&
		!cmsPreview
	) {
		const url = request.nextUrl.clone();
		url.pathname = "/_not-found";
		return NextResponse.rewrite(url, {
			status: 404,
			headers: { "x-robots-tag": "noindex" },
		});
	}

	// RESOURCE EXISTENCE GATE -> real 404 for a product, collection, category or
	// Saleor page that the authority says is not there.
	//
	// This is the only layer that can decide it. Under cacheComponents the status
	// line is committed before any page component's lookup resolves, and the
	// compiler enforces that — see docs/design/seo-hard-404-analysis-20260806.md.
	// The Next docs prescribe the same remedy by name.
	//
	// Ships OFF and stays off until ROUTE_EXISTENCE_GATE=on plus an explicit
	// market and family list. `absent` is the ONLY verdict that 404s; a timeout,
	// a non-200, malformed JSON, GraphQL errors, an open breaker or a saturated
	// concurrency limit all return `unknown` and fall through to exactly today's
	// behaviour. See src/lib/route-existence.ts for why that asymmetry is the
	// whole safety argument.
	//
	// `x-maky-gate` is attached to every gated response, not just the 404s. During
	// the canary rollout the question is not only "did anything 404" but "is the
	// gate even looking at this URL, and what did it conclude" — and a header is
	// the only way to ask that of a live request without turning on debug logging.
	let gateVerdict: string | null = null;

	if (first && FRIENDLY_SLUGS.has(first) && isGateEnabled()) {
		const decision = classifyRoute(first, normalizePathname(pathname).split("/").filter(Boolean));

		if (!decision) {
			gateVerdict = "unclassified";
		} else if (!gateEnabledFor(first, decision.family)) {
			gateVerdict = `${decision.family}:not-armed`;
		} else {
			const verdict = await lookupExistence(decision.family, decision.slug, decision.channel);
			gateVerdict = `${decision.family}:${verdict}`;

			// SALEOR IS DOWN, AND A CRAWLER IS ASKING -> 503, come back later.
			//
			// The crawlers in HTML_LIMITED_BOTS (Googlebot among them) are served the finished page,
			// so for them the answer waits for the page's data. With Saleor down that answer is the
			// page's temporarily-unavailable state: HTTP 200 with `noindex` — which a search engine
			// reads as "drop this product", for a product that has not gone anywhere. Only an OPEN
			// BREAKER counts (a run of failed probes, not one slow one), and only crawlers get it:
			// a visitor still gets the page, which recovers on its own the moment Saleor does.
			if (
				verdict === "unknown" &&
				saleorUnwell() &&
				HTML_LIMITED_BOTS.test(request.headers.get("user-agent") ?? "")
			) {
				return new NextResponse(null, {
					status: 503,
					headers: {
						"retry-after": "120",
						"cache-control": "no-store",
						"x-maky-gate": `${gateVerdict}:unwell`,
					},
				});
			}

			if (verdict === "absent") {
				const url = request.nextUrl.clone();
				// `/_not-found`, and it has to be.
				//
				// A market-aware target under `[channel]` was tried first and measured:
				// the gate reported `x-maky-gate: product:absent`, rewrote there with
				// `status: 404`, and the response came back HTTP 200. That route is
				// partially prerendered (◐), and a PPR route takes its status from its
				// own prerender entry — app-page.js:1112 — which overrides the
				// rewrite's. `/_not-found` is fully static (○), so the rewrite status
				// stands. Same constraint that put this decision in the proxy at all,
				// arriving from a third direction.
				//
				// The cost is the body: a gate 404 renders the English global page
				// rather than the localized market one. An in-app notFound() still gets
				// the localized boundary. Recovering it needs a fully static per-market
				// 404, which is a follow-up — the status is the part that matters to a
				// crawler.
				url.pathname = "/_not-found";
				return NextResponse.rewrite(url, {
					status: 404,
					headers: { "x-robots-tag": "noindex", "x-maky-gate": gateVerdict },
				});
			}
		}
	}

	// A CRAWLER ON A PRODUCT PAGE -> the page's own product read decides 200 or 503.
	//
	// The breaker above only catches an outage the existence query itself sees. When Saleor
	// answers that small query but fails the page's full product read, a crawler that is served
	// the finished page (`htmlLimitedBots`) got HTTP 200 with `noindex` and no canonical — a
	// "drop this product" for a product that has not gone anywhere. The page cannot change its
	// own status (the shell decides it under cacheComponents), so it is decided here, from the
	// SAME read the page will render: the preflight asks the page's resolver over loopback, which
	// fills or reads the page's own `"use cache"` entry. No second Saleor read, no window in which
	// the status was decided by one read and the page rendered from another. Only a proven
	// `upstream-error` is a 503; anything the preflight could not find out lets the request
	// through unchanged. Visitors are never asked about — they keep the page, which recovers on
	// its own. See src/lib/bot-preflight.ts.
	let preflight: string | null = null;
	if (
		first &&
		FRIENDLY_SLUGS.has(first) &&
		(request.method === "GET" || request.method === "HEAD") &&
		isBotPreflightEnabled() &&
		HTML_LIMITED_BOTS.test(request.headers.get("user-agent") ?? "")
	) {
		const decision = classifyRoute(first, normalizePathname(pathname).split("/").filter(Boolean));
		// A CRAWLER ON A CATEGORY, WHILE THE QUEUE FOR SALEOR REFUSES READS -> 503, come back later.
		//
		// The same defect as the product's, with no read of its own to ask: a category (or a vehicle page below)
		// built from a refused read is a page with `noindex` and a 200. Only while a queue in this process has
		// refused a read in the last seconds (`saleorQueueShedding`) and only for the crawlers that are served
		// the finished page; a visitor is never asked about, and a crawler that comes when the line is short
		// gets the page as before.
		if (decision?.family === "category" && saleorQueueShedding()) {
			return shedding503(gateVerdict);
		}
		if (decision?.family === "product") {
			const answer = await preflightProductOutcome(decision.slug, decision.channel);
			preflight = describePreflight(answer);
			logSkippedPreflight(answer);
			if (answer.verdict === "upstream-error") {
				return new NextResponse(null, {
					status: 503,
					headers: {
						"retry-after": "120",
						"cache-control": "no-store",
						"x-maky-preflight": preflight,
						...(gateVerdict ? { "x-maky-gate": gateVerdict } : {}),
					},
				});
			}
			// THE SLOVAK SLUG IN A FOREIGN MARKET -> the market's own slug, 301.
			//
			// The page finds a product by its base slug in every market, so it was served at a
			// second, untranslated address. The read the preflight just made (the page's own) knows
			// the market's slug, so a crawler is told here, with a real status and no question to
			// Saleor beyond the one the page asks anyway. A visitor is moved by the page itself,
			// which cannot set a status (`[productSlug]/page.tsx`). See `lib/saleor/base-slug-alias.ts`.
			if (answer.verdict === "found" && answer.movedTo && answer.movedTo !== decision.slug) {
				const url = request.nextUrl.clone();
				url.pathname = "/" + first + "/" + answer.movedTo;
				const moved = NextResponse.redirect(url, 301);
				moved.headers.set("x-maky-preflight", preflight);
				return moved;
			}
		}
	}

	// REWRITE friendly slug -> Saleor channel slug (URL stays /sk/...)
	//
	// A root-level category is carried onto its route file in the same hop. The root
	// is a namespace shared with product slugs, and this set is what tells them apart
	// without an upstream call on every request: `/sk/stresne-nosice` is a category,
	// `/sk/stresny-nosic-nordrive-...` falls through to `[productSlug]`.
	//
	// A category slug wins over a product with the same slug. That case does not exist
	// (0 of 9,587 product slugs collide) and `pnpm check:nav` fails if it ever does —
	// but the precedence has to be decided somewhere, and shadowing a product is the
	// recoverable direction: the product keeps a working URL under `/{market}/products/`,
	// while a shadowed category would have no URL at all. A category the live list LEARNS is
	// held to a stricter rule: it is routed only if no product in any channel held its slug
	// when it was first seen, so nothing that serves a product today is taken over by a
	// category created later.
	if (first && FRIENDLY_SLUGS.has(first)) {
		// Decided on the NORMALIZED path and rewritten with the raw one.
		//
		// Client-side navigation asks for `/sk/stresne-boxy.rsc` and
		// `/sk/stresne-boxy/_segments/<id>.segment.rsc`. Matching the raw segment
		// against the catalogue misses both — `"stresne-boxy.rsc"` is not a category
		// slug — so the category would fall through to `[productSlug]` and every
		// in-app link into a category would break while the first, full-page load
		// looked perfect. The suffix has to survive into the rewrite, though, or Next
		// gets a document request where it asked for a flight response.
		const normalized = normalizePathname(pathname).split("/").filter(Boolean);
		// `>= 2`, not `=== 2`: the vehicle category pages live BELOW a category slug
		// (`/sk/stresne-nosice/bmw/...`) and are served by a catch-all inside the same
		// internal `categories/[slug]` route. Adding a real `stresne-nosice/` directory
		// instead would have made the slug a market-root segment, which
		// `categories.test.ts` forbids outright — a category slug and a route segment
		// must stay distinguishable, or `[productSlug]` cannot tell them apart.
		//
		// A foreign market's localized root (`/cz/stresni-nosice`) is carried the same way, with
		// its own spelling kept in the internal path: the vehicle pages are looked up by the URL
		// the catalogue publishes them under, and the page maps the segment back to the base slug
		// for Saleor. Only the market's own spelling — `/cz/dachtraeger` is not a category here.
		const internalRest =
			normalized.length >= 2 &&
			(isCategorySlug(normalized[1]) || isLocalizedRootSegment(first, normalized[1]))
				? CATEGORY_ROUTE_PREFIX + "/" + segments.slice(1).join("/")
				: undefined;
		// A VEHICLE CATEGORY ADDRESS WITH NO PAGE -> real 404; one CFM merged away -> 301 to what remained.
		//
		// `/sk/stresne-nosice/volkswagen/transporter` names a model the fitment tree has and CFM has not
		// written a page for. The route answers it with `notFound()`, but a PPR route has flushed its
		// shell by then: HTTP 200, title "MAKY.STORE", no H1, `noindex` — an empty page (Marek, 2026-11-07:
		// there are no empty pages). The status can only be chosen here, from the page's own resolution
		// (`vehicle-page-outcome.ts`, asked over loopback); only a definite answer changes anything, so an
		// app that cannot be asked, or a catalogue it cannot read, serves the request as before. In every
		// market: a market with no catalogue text yet has no vehicle pages, and says so with a 404.
		if (
			internalRest &&
			normalized.length >= 3 &&
			(request.method === "GET" || request.method === "HEAD") &&
			isVehiclePageGateEnabled()
		) {
			const decoded = normalized.slice(2).map((part) => {
				try {
					return decodeURIComponent(part);
				} catch {
					return null;
				}
			});
			const root = (() => {
				try {
					return decodeURIComponent(normalized[1]);
				} catch {
					return null;
				}
			})();
			if (
				HTML_LIMITED_BOTS.test(request.headers.get("user-agent") ?? "") &&
				isBotPreflightEnabled() &&
				saleorQueueShedding()
			) {
				return shedding503(gateVerdict);
			}
			if (root !== null && decoded.every((part): part is string => part !== null)) {
				const answer = await preflightVehiclePage(CHANNEL_MAP[first].saleorSlug, root, decoded);
				if (answer.verdict === "redirect") {
					const url = request.nextUrl.clone();
					url.pathname = answer.href;
					return NextResponse.redirect(url, 301);
				}
				if (answer.verdict === "absent") {
					const url = request.nextUrl.clone();
					url.pathname = "/_not-found";
					return NextResponse.rewrite(url, {
						status: 404,
						headers: { "x-robots-tag": "noindex", "x-maky-vehicle-page": "absent" },
					});
				}
			}
		}
		const res = marketRewrite(request, first, gateVerdict, internalRest);
		if (preflight) res.headers.set("x-maky-preflight", preflight);
		// A preview is never indexed or stored, in a live market as much as in any other.
		if (cmsPreview) {
			res.headers.set("x-robots-tag", CMS_PREVIEW_ROBOTS_HEADER);
			res.headers.set("cache-control", CMS_PREVIEW_CACHE_CONTROL);
		}
		return res;
	}

	// A PAGE OF THE OLD SHOP THAT MOVED -> one permanent redirect to where it lives now.
	//
	// The gate below is right that an unknown first segment is not a page, and it stays. But the
	// domain was a WooCommerce shop with its products at the root, search engines still list some of
	// them, and a product that exists today under another address must not answer 404 for it
	// (Bing Webmaster Tools, 2026-11-07: /nosic-bicyklov-thule-epos-2-978100). The table is explicit,
	// product by product, and decided here, in front of the 404 and behind everything that serves
	// something, so an entry can never take a market, a category or a file over. See
	// src/lib/legacy-root-redirects.ts for what may go in it and what may not.
	if (first && !RESERVED_FIRST_SEGMENTS.has(first)) {
		const moved = legacyRootRedirectTarget(pathname);
		if (moved) {
			// Built from the origin, not cloned from the request: a clone remembers that the old address
			// ended in a slash (the old shop's did) and puts it back on the new one.
			const url = new URL(moved, request.nextUrl.origin);
			url.search = request.nextUrl.search;
			return NextResponse.redirect(url, 301);
		}
	}

	// INVALID FIRST SEGMENT -> real 404.
	//
	// Everything above this point has claimed the request or it is not a market
	// URL at all. Without this gate `[channel]` accepted any string, so
	// /pilcicke-nohavice-engelbert-strauss-kwf-profi, /wishlist, /admin and
	// /products all rendered the storefront with a 200 and `index, follow` — and
	// then the rendered page's own navigation emitted seven category links under
	// that same bogus prefix. Google indexed the result. It was a generator, not
	// a stray URL.
	//
	// The status has to be decided here and not in a page component: under PPR
	// the shell is already flushed by the time notFound() could run, so the
	// response would come back 200 with a noindex tag — which does not remove
	// anything already in the index. The acceptance criterion is `curl -I`.
	if (first && !RESERVED_FIRST_SEGMENTS.has(first)) {
		const url = request.nextUrl.clone();
		url.pathname = "/_not-found";
		return NextResponse.rewrite(url, {
			status: 404,
			headers: { "x-robots-tag": "noindex" },
		});
	}

	return NextResponse.next();
}

/**
 * The response to fall back to when our own code throws.
 *
 * NOT `NextResponse.next()`. That emits `x-middleware-next: 1` and leaves the URL
 * untouched, so the app matches `[channel] = "sk"` instead of `"sk-eur"`: an empty
 * catalogue, Slovak copy under every market, no preview `noindex`, and — because
 * the legal pages test `REVERSE_MAP[channel] !== "sk"` — all seven statutory pages
 * calling notFound() on the Slovak market. A blanket next() would turn one thrown
 * exception into a worse outage than the exception. So a market URL still gets its
 * channel rewrite; next() is right only for a path with no market prefix.
 */
function failOpen(request: NextRequest): NextResponse {
	try {
		const first = request.nextUrl.pathname.split("/").filter(Boolean)[0];
		return first && FRIENDLY_SLUGS.has(first) ? marketRewrite(request, first, "error") : NextResponse.next();
	} catch {
		// Rebuilding the rewrite is itself what broke. Nothing left to try.
		return NextResponse.next();
	}
}

/**
 * Fail open on any exception, and say so in the log.
 *
 * The gate below was designed to fail open on what *Saleor* does — a timeout, a
 * 5xx, malformed JSON. It was not designed to fail open on what *this file* does,
 * and the proxy runs before every page: an exception here is a site-wide 500, not
 * a degraded page.
 *
 * `classifyRoute` calling bare `decodeURIComponent` on an attacker-supplied
 * segment was the throw site that prompted this. Measured before believing it:
 * a singly-malformed `/sk/%E0%A4%A` never reaches us at all — nginx answers 400
 * and Next rejects the URL before the proxy runs — so that particular input was
 * never the 500 it was reported to be. A DOUBLE-encoded `/sk/%25E0%25A4%25A` does
 * arrive, and decodes cleanly, so it did not throw either. The guard stays because
 * "no input reaches it today" is a property of nginx and of Next's URL handling,
 * not of this file, and neither is ours to depend on.
 *
 * That is also the argument for this wrapper. A guard only covers the throw site
 * somebody thought of, and the one somebody thought of turned out not to be the
 * live one. This covers the ones nobody has found yet.
 *
 * `await route(...)` — the await is load-bearing. Returning the promise unawaited
 * would let a rejection escape the try block entirely.
 */
/** What a crawler is told while the queue for Saleor is refusing reads: not now, ask again in a minute. */
function shedding503(gateVerdict: string | null): NextResponse {
	return new NextResponse(null, {
		status: 503,
		headers: {
			"retry-after": "60",
			"cache-control": "no-store",
			"x-maky-preflight": "queue-shedding",
			...(gateVerdict ? { "x-maky-gate": gateVerdict } : {}),
		},
	});
}

export async function proxy(request: NextRequest) {
	try {
		return await route(request);
	} catch (error) {
		console.error(
			`[proxy] ${JSON.stringify({
				event: "fail-open",
				pathname: request.nextUrl.pathname,
				gate: isGateEnabled(),
				name: error instanceof Error ? error.name : typeof error,
				message: error instanceof Error ? error.message : String(error),
			})}`,
		);
		return failOpen(request);
	}
}

export const config = {
	// Only `api` and `_next` are excluded here. The previous pattern also carried
	// `.*\..*`, i.e. every path containing a dot anywhere — which meant the proxy
	// never ran for /admin.php, /wp-login.php, /index.php or /does.not.exist. Those
	// answered HTTP 200 with `index, follow` and a self-canonical, and the rendered
	// page emitted twelve more crawlable links under the same bogus prefix. It was
	// the same generator the invalid-first-segment gate was written to kill, still
	// open for dotted segments, on a domain migrated off WooCommerce.
	//
	// Static files and root metadata routes are now recognised inside `proxy()`
	// from a generated list instead. That costs one Set lookup on requests that
	// used to skip the proxy entirely, and buys a gate with no hole in it.
	matcher: [
		"/((?!api/|_next/).*)",
		// The one thing under `_next` the proxy sees: a picture in a width the shop no longer offers
		// (`lib/retired-image-widths.ts`). Next reads this list at build time, so the widths are written out.
		{
			source: "/_next/image",
			has: [{ type: "query", key: "w", value: "(32|48|96|750|828|1080|2048|3840)" }],
		},
	],
};
