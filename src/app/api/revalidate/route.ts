import { revalidatePath, revalidateTag } from "next/cache";
import { NextRequest, after } from "next/server";
import { CACHE_PROFILES, buildTag, buildPath } from "@/lib/cache-manifest";
import { extractBearerToken, verifySecret, verifyWebhookSignature } from "@/lib/api-auth";
import { getLocaleFromChannel } from "@/config/locale";
import { CHANNEL_MAP, SALEOR_SLUGS } from "@/lib/channel-map";
import { categoryBaseSlug, categorySegment } from "@/config/category-routes";
import { parseIssuedAtMs, parseWebhookPayload } from "@/lib/saleor/webhook-payload";
import { productMissTagFor } from "@/lib/saleor/product-cache-tags";
import { forgetProductExistence } from "@/lib/route-existence";
import { refreshLiveCategories } from "@/lib/live-categories";
import { markSitemapStale } from "@/lib/seo/sitemap-snapshot";
import { expireCategoryAnswers } from "@/lib/listing/category-invalidation";
import { invalidateKept } from "@/lib/cache/kept-read";
import { abandonFlush, flushThrottled, submitThrottled } from "@/lib/revalidate-throttle";
import {
	expireShelf,
	forgetCategoryIds,
	shelvesOf,
	shelvesTouchedBy,
	type AnnouncedProduct,
} from "@/lib/homepage/shelf-store";
import { verifySaleorJws } from "@/lib/saleor/webhook-jws";
import { detailAllowed, recordRevalidateRequest, type Outcome } from "@/lib/revalidate-stats";
import { noteRevalidateArrival, revalidateWindowMs } from "@/lib/revalidate-load";

/**
 * Webhook endpoint for cache invalidation.
 *
 * Configure in Saleor Dashboard:
 * 1. Go to Configuration → Webhooks
 * 2. Create webhook pointing to: https://your-site.com/api/revalidate
 * 3. Select events: PRODUCT_UPDATED, CATEGORY_UPDATED, etc.
 * 4. Copy the secret key and set as SALEOR_WEBHOOK_SECRET env var
 *
 * Security:
 * - Verifies Saleor's HMAC signature (timing-safe)
 * - Falls back to Bearer token / x-revalidate-secret header
 */

/**
 * How long a category event waits for the live category list to reload. Saleor holds one of its two Celery
 * workers for as long as this answer takes (and gives up on it after 18 s), so the whole handler has to
 * answer well inside a second.
 */
const LIVE_CATEGORIES_WAIT_MS = 700;

/**
 * Whether an event from Saleor (a request with a verified JWS) is acted on. Until `SALEOR_WEBHOOK_APPLY=1`
 * is in `.env` the route only verifies and logs it, which is how the subscription is checked against the real
 * Saleor before it is allowed to expire anything. CFM's calls (Bearer) and the legacy HMAC are not held back.
 */
const saleorEventsApplied = () => process.env.SALEOR_WEBHOOK_APPLY === "1";

/** `Saleor-Signature` of a JWS is `<protected>..<signature>`; the legacy HMAC is a bare hex string. */
const isDetachedJws = (signature: string | null): signature is string =>
	!!signature && signature.includes("..");

// ============================================================================
// Revalidation helper — keeps the switch cases DRY
// ============================================================================

/**
 * Expire NOW, rather than "revalidate soon".
 *
 * The named profiles (`minutes`, `hours`, `days`) are stale-while-revalidate:
 * after a purge the next request is still served the old entry while the new one
 * is fetched behind it. That is right for ordinary drift and wrong for a
 * publication event — "this product now exists" must not be eventually true.
 */
const IMMEDIATE = { expire: 0 } as const;

function revalidateProfile(
	profile: (typeof CACHE_PROFILES)[keyof typeof CACHE_PROFILES],
	channel: string,
	locale: string,
	slug: string,
	tags: string[],
	paths: string[],
) {
	const identity = { channel, locale, slug };
	const tag = buildTag(profile, identity);
	revalidateTag(tag, IMMEDIATE);
	tags.push(tag);

	const path = buildPath(profile, identity);
	if (path) {
		revalidatePath(path);
		paths.push(path);
	}
}

/**
 * Every Saleor channel, or just the one the event named.
 *
 * Cache keys carry channel AND locale (`product:{channel}:{locale}:{slug}`), and
 * a Saleor product payload carries no channel at all — so falling back to
 * `DefaultChannelSlug` purged one market out of twelve and left the other eleven
 * serving the old entry until it expired on its own. A product event is not
 * channel-specific; the fan-out has to match the key.
 */
function targetChannels(named: string | undefined): string[] | null {
	if (named) return isKnownChannel(named) ? [named] : null;
	return Object.values(CHANNEL_MAP).map((config) => config.saleorSlug);
}

/**
 * A channel this storefront serves, spelled the way Saleor spells it (`at-eur`, not `at`).
 *
 * Checked because the locale is DERIVED from it, and `getLocaleFromChannel` answers an
 * unknown slug with the default locale rather than an error. So `{"channel": "xx"}` used to
 * come back 200 with `success: true` and a tag like `product:xx:sk-SK:<slug>` — which purges
 * nothing any page reads, and tells the caller the opposite. A typo must fail loudly, and it
 * must never be quietly turned into a Slovak purge.
 */
function isKnownChannel(channel: string): boolean {
	return SALEOR_SLUGS.has(channel);
}

/**
 * A category, however the event spells it.
 *
 * The cached category entry is keyed by the BASE slug (`category:cz-czk:cs-CZ:stresne-nosice`),
 * while the page it renders lives at the market's own segment
 * (`/cz-czk/categories/stresni-nosice`, served publicly as `/cz/stresni-nosice`). CFM may send
 * either spelling, so both are resolved through `config/category-routes.ts` rather than trusted.
 */
function revalidateCategory(
	channel: string,
	locale: string,
	slug: string,
	tags: string[],
	paths: string[],
	/** `drop`: the category itself changed. `stale`: a product in it did (`expireCategoryAnswers`). */
	kept: "drop" | "stale",
) {
	const base = categoryBaseSlug(channel, slug);
	// The answers the process keeps under the entry the tag expires (`@/lib/cache/kept-read`).
	expireCategoryAnswers(channel, base, kept);
	const segment = categorySegment(channel, base);
	revalidateProfile(CACHE_PROFILES.categories, channel, locale, base, tags, paths);
	if (segment !== base) {
		const path = buildPath(CACHE_PROFILES.categories, { channel, locale, slug: segment });
		if (path) {
			revalidatePath(path);
			paths.push(path);
		}
	}
}

/** The vehicle-page offer for one channel — see `CACHE_PROFILES.fitmentOffers`. */
function revalidateOffers(channel: string, locale: string, tags: string[]) {
	const tag = buildTag(CACHE_PROFILES.fitmentOffers, { channel, locale });
	revalidateTag(tag, IMMEDIATE);
	tags.push(tag);
}

/**
 * Every cached "no such product" answer in one foreign channel — see
 * `CACHE_PROFILES.productMisses`. The event names the product by its base slug, but a miss
 * cached at `/de/<translated-slug>` before that translation existed has no base slug to be
 * named by; this is the only way it hears that the translation, the listing or the category
 * translation it was waiting for has landed. Nothing in Slovakia is tagged, so nothing there.
 */
function revalidateProductMisses(channel: string, locale: string, tags: string[]) {
	const tag = productMissTagFor(channel, locale);
	if (!tag) return;
	revalidateTag(tag, IMMEDIATE);
	tags.push(tag);
}

/** Every shelf of the homepage of these markets, for a change that names no product: a category, a purge by hand. */
function expireAllShelves(channels: readonly string[]) {
	for (const channel of channels) for (const shelf of shelvesOf(channel)) expireShelf(channel, shelf);
}

/**
 * Runs `work` through the throttle (`@/lib/revalidate-throttle`): now, or once at the end of the window
 * for every event that arrived inside it. The flush runs in `after()`, which keeps the request store the
 * revalidation calls need; its tags and paths are not in this request's response (they were not expired
 * by it), and the count of deferred units goes to the log. `windowMs` is the request's own window: 30 s, or
 * five minutes while a batch lasts (`@/lib/revalidate-load`).
 */
function throttledRevalidation(key: string, work: () => void, windowMs: number): "ran" | "deferred" {
	const submitted = submitThrottled(key, work, Date.now(), windowMs);
	if (submitted.outcome === "ran") return "ran";
	if (submitted.flushInMs !== null) {
		const wait = submitted.flushInMs + 50;
		try {
			after(async () => {
				await new Promise((resolve) => setTimeout(resolve, wait));
				flushThrottled(key);
			});
		} catch {
			// No request scope to hold the flush (a test, or a Next that refuses). The work stays pending: the next
			// event past the window carries it, and the entries expire on their own lifetime otherwise.
			abandonFlush(key);
		}
	}
	return "deferred";
}

// ============================================================================
// POST — Saleor webhook
// ============================================================================

/** What the handler learns about a request that the timing around it reports. */
interface RequestNote {
	/** The event type (`ProductUpdated`), or the kind of resource when the body names none. */
	type?: string;
	/** A verified Saleor event that was only logged. */
	loggedOnly?: boolean;
	/** Received minus `issuedAt`, for a signed delivery of Saleor that said when it was issued. */
	delayMs?: number;
}

/**
 * Times the handling and counts it (`@/lib/revalidate-stats`): one `[revalidate-events]` line a minute says how
 * many requests of which type, what became of them and how long they took, so "answers inside a second" can be read
 * off the log after a night of CFM writes instead of assumed.
 */
export async function POST(request: NextRequest) {
	const started = performance.now();
	const receivedAt = Date.now();
	const note: RequestNote = {};
	let response: Response | undefined;
	try {
		response = await handlePost(request, note, receivedAt);
		return response;
	} finally {
		const status = response?.status ?? 500;
		const outcome: Outcome =
			status === 401
				? "unauthorized"
				: status === 503
					? "key-unavailable"
					: status >= 400
						? "rejected"
						: note.loggedOnly
							? "logged-only"
							: "applied";
		recordRevalidateRequest({
			type: note.type ?? request.headers.get("saleor-event") ?? undefined,
			outcome,
			ms: performance.now() - started,
			...(note.delayMs !== undefined ? { delayMs: note.delayMs } : {}),
		});
	}
}

async function handlePost(request: NextRequest, note: RequestNote, receivedAt: number) {
	// The bytes, not the text: a JWS with an unencoded payload is a signature over exactly these.
	const bytes = new Uint8Array(await request.arrayBuffer());
	const rawBody = Buffer.from(bytes).toString("utf8");

	const signature = request.headers.get("saleor-signature");
	let fromSaleor = false;
	if (isDetachedJws(signature)) {
		const jws = await verifySaleorJws(bytes, signature);
		if (!jws.ok && jws.kind === "unavailable") {
			// Not a refusal: Saleor repeats a 5xx (10 s, 20 s, … for five tries) and never repeats a 401.
			if (detailAllowed("key-unavailable")) {
				console.error(
					"[Revalidate] Saleor's signing key could not be read:",
					jws.reason.replace(/[\r\n]/g, ""),
				);
			}
			return Response.json({ error: "Signing key unavailable" }, { status: 503 });
		}
		if (!jws.ok) {
			if (detailAllowed("unauthorized")) {
				console.warn("[Revalidate] Invalid signature or secret (JWS):", jws.reason.replace(/[\r\n]/g, ""));
			}
			return Response.json({ error: "Unauthorized" }, { status: 401 });
		}
		fromSaleor = true;
	} else if (!verifyWebhookSignature(rawBody, signature)) {
		const token = extractBearerToken(request) ?? request.headers.get("x-revalidate-secret");
		if (!verifySecret(token)) {
			if (detailAllowed("unauthorized")) console.warn("[Revalidate] Invalid signature or secret");
			return Response.json({ error: "Unauthorized" }, { status: 401 });
		}
	}

	// Past authentication: this request counts towards "a batch is running", which stretches the window.
	noteRevalidateArrival(receivedAt);
	const windowMs = revalidateWindowMs(receivedAt);
	const throttled = (key: string, work: () => void) => throttledRevalidation(key, work, windowMs);
	/** Every shelf of the homepage has a key of its own, so a change in one category leaves the others in use. */
	const expireShelves = (channel: string, shelves: readonly string[]) => {
		for (const shelf of shelves) throttled(`shelf:${channel}:${shelf}`, () => expireShelf(channel, shelf));
	};

	try {
		const payload = JSON.parse(rawBody);

		if (fromSaleor) {
			// How long the notice took to get here, which Saleor reads to see whether its queue builds up.
			const issuedAt = parseIssuedAtMs(payload);
			if (issuedAt !== undefined) note.delayMs = receivedAt - issuedAt;
		}

		if (process.env.NODE_ENV === "development") {
			console.log("[Revalidate] Raw payload:", JSON.stringify(payload, null, 2));
		}

		const resource = parseWebhookPayload(payload);
		const { kind, slug, previousSlug, categorySlug, unnamedProduct } = resource;
		note.type = resource.eventType ?? request.headers.get("saleor-event") ?? kind;

		if (fromSaleor && !saleorEventsApplied()) {
			note.loggedOnly = true;
			// The first few of a window print in full (the shape is what this mode is for); the rest are counted.
			if (detailAllowed("logged-only")) {
				const clean = (value: string | undefined) => value?.replace(/[\r\n]/g, "");
				console.log("[Revalidate] Saleor event, verified, NOT applied (SALEOR_WEBHOOK_APPLY is not 1):", {
					event: clean(resource.eventType ?? request.headers.get("saleor-event") ?? undefined),
					type: kind,
					slug: clean(slug),
					category: clean(categorySlug),
					channel: clean(resource.channel),
				});
			}
			return Response.json({ success: true, applied: false });
		}

		const revalidatedPaths: string[] = [];
		const revalidatedTags: string[] = [];
		/** Units of market-wide work this event left to the end of the throttle window. */
		let deferred = 0;

		/** A menu or an attribute changes no URL and no listing. */
		const touchesCatalogue = kind !== "menu" && kind !== "attribute";

		const channels = targetChannels(resource.channel);
		if (!channels) {
			console.warn("[Revalidate] Unknown channel:", String(resource.channel).replace(/[\r\n]/g, ""));
			return Response.json({ error: "Unknown channel" }, { status: 400 });
		}

		// A category event may be the one that announces a category the proxy has never heard of.
		// The live list (`lib/live-categories.ts`) is brought up to date BEFORE anything is expired,
		// so a render that re-fills a cache this event is about to expire already knows the
		// category's root URL — otherwise it bakes a `/categories/…` link into that cache. Waits at
		// most LIVE_CATEGORIES_WAIT_MS and never fails the revalidation: the live list reports its
		// own failures, and the minute-old refresh the proxy starts is the fallback.
		if (kind === "category") {
			try {
				await refreshLiveCategories({ force: true, waitMs: LIVE_CATEGORIES_WAIT_MS });
			} catch (error) {
				console.error("[Revalidate] live category list refresh failed:", error);
			}
		}

		for (const channel of channels) {
			const locale = getLocaleFromChannel(channel);

			// A rename has to purge BOTH slugs. Only the new one was ever purged, so
			// the old URL kept serving the live product — indexable, and competing
			// with the URL that replaced it.
			const slugs = [slug, previousSlug].filter((value): value is string => Boolean(value));

			// What one event expires for ONE record goes out at once; what it expires for the whole market (the
			// product list, the category's listing, the offers, the homepage, the sitemap data) goes through the
			// throttle for a product event, because a catalogue write is hundreds of events
			// (`@/lib/revalidate-throttle`). The order of the calls is the order of the answer CFM checks.
			const expireProductList = () => {
				revalidatePath(`/${channel}/products`);
				revalidatedPaths.push(`/${channel}/products`);
			};
			/** The homepage carries listing modules built from the same catalogue. */
			const expireHomeAndSitemap = () => {
				revalidatePath(`/${channel}`);
				revalidatedPaths.push(`/${channel}`);
				// This channel's sitemap shards and the index entry counting them. The Saleor walk behind
				// them is tagged per channel, so a Czech event re-reads the Czech catalogue only.
				const sitemapTag = buildTag(CACHE_PROFILES.sitemap, { channel, locale });
				revalidateTag(sitemapTag, IMMEDIATE);
				revalidatedTags.push(sitemapTag);
			};

			switch (kind) {
				case "product": {
					for (const value of slugs) {
						revalidateProfile(
							CACHE_PROFILES.products,
							channel,
							locale,
							value,
							revalidatedTags,
							revalidatedPaths,
						);
					}
					if (throttled(`list:${channel}`, expireProductList) === "deferred") deferred++;
					if (categorySlug) {
						const base = categoryBaseSlug(channel, categorySlug);
						const category = () =>
							revalidateCategory(channel, locale, categorySlug, revalidatedTags, revalidatedPaths, "stale");
						if (throttled(`category:${channel}:${base}`, category) === "deferred") deferred++;
					}
					// Saleor lists a category's products together with those of its subcategories, so the parent's
					// listing changes with the product as well.
					if (resource.parentCategorySlug) {
						const parent = resource.parentCategorySlug;
						const base = categoryBaseSlug(channel, parent);
						const work = () =>
							revalidateCategory(channel, locale, parent, revalidatedTags, revalidatedPaths, "stale");
						if (throttled(`category:${channel}:${base}`, work) === "deferred") deferred++;
					}
					// Price, publication and purchasability all show on the generation pages too, and those
					// read the product outside any `"use cache"` entry.
					const rest = () => {
						revalidateOffers(channel, locale, revalidatedTags);
						revalidateProductMisses(channel, locale, revalidatedTags);
						expireHomeAndSitemap();
					};
					if (throttled(`market:${channel}`, rest) === "deferred") deferred++;
					// The homepage's products are kept outside the entries expired above: only the shelves this
					// product can be on are read again.
					const changed: AnnouncedProduct = {
						slugs,
						...(resource.productId ? { id: resource.productId } : {}),
						...(resource.translationOnly ? { translationOnly: true } : {}),
						...(categorySlug ? { categorySlug: categoryBaseSlug(channel, categorySlug) } : {}),
						...(resource.parentCategorySlug
							? { parentCategorySlug: categoryBaseSlug(channel, resource.parentCategorySlug) }
							: {}),
					};
					expireShelves(channel, shelvesTouchedBy(channel, changed));
					// Joining or leaving a collection shows on the collection's own page.
					for (const collection of resource.collectionSlugs ?? []) {
						const work = () =>
							revalidateProfile(
								CACHE_PROFILES.collections,
								channel,
								locale,
								collection,
								revalidatedTags,
								revalidatedPaths,
							);
						if (throttled(`collection:${channel}:${collection}`, work) === "deferred") deferred++;
					}
					break;
				}

				case "category":
					for (const value of slugs) {
						revalidateCategory(channel, locale, value, revalidatedTags, revalidatedPaths, "drop");
					}
					// A category created, renamed, moved or deleted changes its parent's list of subcategories.
					if (resource.parentCategorySlug) {
						revalidateCategory(
							channel,
							locale,
							resource.parentCategorySlug,
							revalidatedTags,
							revalidatedPaths,
							"drop",
						);
					}
					expireProductList();
					// The offer prints the category's name, and refuses a product whose
					// category has no translation — so a category translation landing or
					// changing decides what a generation page may list.
					revalidateOffers(channel, locale, revalidatedTags);
					// The same refusal decides whether a PDP exists: a product waiting only
					// for its category's translation was cached as not-found.
					revalidateProductMisses(channel, locale, revalidatedTags);
					expireHomeAndSitemap();
					forgetCategoryIds();
					expireAllShelves([channel]);
					break;

				case "collection":
					for (const value of slugs) {
						revalidateProfile(
							CACHE_PROFILES.collections,
							channel,
							locale,
							value,
							revalidatedTags,
							revalidatedPaths,
						);
					}
					expireHomeAndSitemap();
					break;

				case "menu": {
					// The menus the header and the footer print, per market.
					const work = () => {
						for (const profile of [CACHE_PROFILES.navigation, CACHE_PROFILES.footerMenu]) {
							const tag = buildTag(profile, { channel, locale });
							revalidateTag(tag, IMMEDIATE);
							revalidatedTags.push(tag);
						}
					};
					if (throttled(`menu:${channel}`, work) === "deferred") deferred++;
					break;
				}

				case "attribute":
					// The filters and brand names are printed by entries that expire on their own lifetime; there is
					// no tag to reach them by name, and expiring a whole market for a renamed attribute value costs
					// more than the minutes it would save.
					break;

				default: {
					// An event we cannot name — an attribute or attribute-value translation,
					// for instance — can still be the last field a product was missing.
					const unnamed = () => {
						revalidateProductMisses(channel, locale, revalidatedTags);
						expireHomeAndSitemap();
					};
					if (throttled(`list:${channel}`, expireProductList) === "deferred") deferred++;
					if (throttled(`market:${channel}`, unnamed) === "deferred") deferred++;
					expireShelves(channel, shelvesOf(channel));
				}
			}

			// The sitemap's kept product list is marked due on every catalogue event, throttled or not: it is a
			// timestamp, and the rebuild it asks for has its own spacing (`MIN_REFRESH_AFTER_EVENT_MS`).
			if (touchesCatalogue) markSitemapStale(channel);
		}

		// Publishing, unpublishing or renaming changes which URLs exist, so the
		// sitemap is stale too — and it is the one surface a crawler reads first. The index and
		// the shards are request-time routes over the tagged walk expired above; the path purge
		// stays for any cached rendering of the index itself.
		if (touchesCatalogue) {
			revalidatePath("/sitemap.xml");
			revalidatedPaths.push("/sitemap.xml");
		}

		// The proxy's existence gate keeps its own answers (60 s "absent", 300 s "exists"), outside
		// every tag above. Without this a product published in a market answered 404 at its new
		// URL for up to a minute after this very event, and an unpublished one kept its 200 soft
		// 404 for five. `existence` (how many answers this handler could see and drop) goes to the
		// log only: the response body is a contract CFM checks field for field.
		const existence =
			kind === "product"
				? forgetProductExistence({
						channels,
						slugs: [slug, previousSlug].filter((value): value is string => Boolean(value)),
					})
				: null;

		if (unnamedProduct) {
			console.warn(
				"[Revalidate] product event carried no slug — listing and sitemap refreshed, but no " +
					"detail page could be targeted. Add `product { slug }` to the webhook subscription.",
			);
		}

		const sanitizedSlug = slug?.replace(/[\r\n]/g, "") ?? "";
		const sanitizedPaths = revalidatedPaths.map((s) => s.replace(/[\r\n]/g, ""));
		const sanitizedTags = revalidatedTags.map((s) => s.replace(/[\r\n]/g, ""));
		// A request of Saleor's is one of thousands in a catalogue write: the first few of a window print their
		// paths and tags, the rest are in the minute's `[revalidate-events]` line. CFM's own calls print as before.
		if (!fromSaleor || detailAllowed("applied"))
			console.log("[Revalidate] Success:", {
				type: kind,
				slug: sanitizedSlug,
				paths: sanitizedPaths,
				tags: sanitizedTags,
				existence,
				...(resource.eventType ? { event: resource.eventType.replace(/[\r\n]/g, "") } : {}),
				...(deferred > 0 ? { deferred } : {}),
			});
		return Response.json({ paths: revalidatedPaths, tags: revalidatedTags, success: true });
	} catch (error) {
		console.error("[Revalidate] Error:", error);
		return Response.json({ error: "Invalid payload" }, { status: 400 });
	}
}

// ============================================================================
// GET — Manual cache clearing (protected by secret)
// ============================================================================

/**
 * @example Path-based revalidation:
 * curl -H "Authorization: Bearer <token>" "https://store.com/api/revalidate?path=/default-channel/products/my-product"
 *
 * @example Tag-based revalidation:
 * curl -H "Authorization: Bearer <token>" "https://store.com/api/revalidate?tag=product:my-product"
 *
 * @example Both at once:
 * curl -H "Authorization: Bearer <token>" "https://store.com/api/revalidate?path=/default-channel/products/my-product&tag=product:my-product"
 *
 * @example Revalidate all cached data:
 * curl -H "Authorization: Bearer <token>" "https://store.com/api/revalidate?all=1"
 */
export async function GET(request: NextRequest) {
	const token = extractBearerToken(request);
	if (!verifySecret(token)) {
		return Response.json({ error: "Unauthorized" }, { status: 401 });
	}

	const searchParams = request.nextUrl.searchParams;
	const path = searchParams.get("path");
	const tag = searchParams.get("tag");
	const all = searchParams.get("all");
	const resource = searchParams.get("resource");
	const channel = searchParams.get("channel");
	const locale = searchParams.get("locale");
	const slug = searchParams.get("slug");

	if (!path && !tag && !all && !resource) {
		return Response.json(
			{ error: "Provide resource identity, path, tag, and/or all parameter" },
			{ status: 400 },
		);
	}

	const revalidatedPaths: string[] = [];
	const revalidatedTags: string[] = [];

	if (all === "1" || all === "true") {
		revalidatePath("/", "layout");
		revalidatedPaths.push("/ (all routes)");
		// Everything the process keeps under those entries goes too (`@/lib/cache/kept-read`).
		invalidateKept(() => true, "drop");
		forgetCategoryIds();
		expireAllShelves([...SALEOR_SLUGS]);

		const fixedTagProfiles = Object.values(CACHE_PROFILES).filter((p) => !p.tagPattern.includes("{"));
		for (const p of fixedTagProfiles) {
			revalidateTag(p.tagPattern, p.cacheProfile);
			revalidatedTags.push(p.tagPattern);
		}

		const slugProfiles = Object.values(CACHE_PROFILES)
			.filter((p) => p.tagPattern.includes("{slug}"))
			.map((p) => p.id);

		console.log(
			"[Revalidate] Full purge:",
			'revalidatePath("/", "layout") invalidates all routes (including slug-based:',
			slugProfiles.join(", ") + ").",
			"Also revalidated fixed tags:",
			fixedTagProfiles.map((p) => p.tagPattern).join(", "),
		);
	}

	if (resource) {
		const profiles = {
			product: CACHE_PROFILES.products,
			category: CACHE_PROFILES.categories,
			collection: CACHE_PROFILES.collections,
		} as const;
		const profile = profiles[resource as keyof typeof profiles];
		if (!profile || !channel || !locale || !slug) {
			return Response.json(
				{ error: "resource requires product|category|collection plus channel, locale, and slug" },
				{ status: 400 },
			);
		}
		// Before the locale check, not after: an unknown channel resolves to the default
		// locale, so `channel=xx&locale=sk-SK` used to pass it.
		if (!isKnownChannel(channel)) {
			return Response.json({ error: "Unknown channel" }, { status: 400 });
		}
		if (getLocaleFromChannel(channel) !== locale) {
			return Response.json({ error: "locale does not belong to channel" }, { status: 400 });
		}
		revalidateProfile(profile, channel, locale, slug, revalidatedTags, revalidatedPaths);
		if (resource === "category") expireCategoryAnswers(channel, categoryBaseSlug(channel, slug), "drop");
	}

	if (path) {
		console.log(
			`[Revalidate] Path: revalidatePath("${path.replace(/[\r\n]/g, "")}") — invalidates this specific route`,
		);
		revalidatePath(path);
		revalidatedPaths.push(path);
		expireAllShelves([...SALEOR_SLUGS].filter((slug) => path === `/${slug}`));
	}

	if (tag) {
		const profile = searchParams.get("profile") || "minutes";
		console.log(
			`[Revalidate] Tag: revalidateTag("${tag.replace(
				/[\r\n]/g,
				"",
			)}", "${profile}") — invalidates "use cache" entries with this tag`,
		);
		revalidateTag(tag, profile);
		revalidatedTags.push(tag);
		// `category:{channel}:{locale}:{slug}`: what is kept under that entry goes with it.
		const [kind, tagChannel, , tagSlug] = tag.split(":");
		if (kind === "category" && tagChannel && tagSlug) expireCategoryAnswers(tagChannel, tagSlug, "drop");
		if (kind === "sitemap" && tagChannel) expireAllShelves([tagChannel]);
	}

	console.log("[Revalidate] Done:", { paths: revalidatedPaths, tags: revalidatedTags });
	return Response.json({ paths: revalidatedPaths, tags: revalidatedTags, success: true });
}
