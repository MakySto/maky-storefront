import "server-only";

import { getLocaleConfigByLocale, getLocaleFromChannel } from "@/config/locale";
import { SearchProductsByIdsDocument } from "@/gql/graphql";
import { catalogLanguageForChannel } from "@/lib/catalog-content/language";
import { marketHref } from "@/lib/channel-map";
import { executePublicGraphQL } from "@/lib/graphql";
import { logUpstreamError, upstreamError } from "@/lib/saleor/resource-outcome";
import { attachTyreFit } from "@/lib/tyre-size/card-fit";
import { resolveTyreInput, resolveTyreText } from "@/lib/tyre-size/size-lookup";
import { inTyrePageOrder } from "@/lib/tyre-size/size-page-order";
import {
	readTyreShelfOffer,
	tyreShelfPath,
	tyreSizePagePath,
	tyreSizeProductIds,
	type TyreShelfOffer,
} from "@/lib/tyre-size/size-page-route";
import { correctBrandTypos } from "./brand-typos";
import { searchProducts, toSearchProducts } from "./saleor-provider";
import {
	SEARCH_PAGE_SIZE,
	type SaleorVariant,
	findTyreText,
	onlyWords,
	correctedCursor,
	parseSearchCursor,
	saleorCursor,
	shelfCursor,
	withoutWords,
} from "./search-plan";
import {
	type ShelfHit,
	type ShelfIndex,
	type ShelfSort,
	nameCarries,
	searchShelf,
	sortShelfHits,
} from "./shelf-index";
import { readShelfIndex } from "./shelf-source";
import { searchWords } from "./words";
import type { SearchProduct, SearchResult } from "./types";
import {
	NO_VEHICLE,
	type VehicleIntent,
	type VehicleNames,
	correctVehicleTypos,
	productWordsOf,
	readVehicleIntent,
} from "./vehicle-intent";
import { type VehicleShortcut, readVehicleCatalog, vehicleShortcuts } from "./vehicle-names";

/**
 * One search, answered: what the words mean first, then where the products come from.
 *
 * ## What the words mean
 *
 *   - a tyre size ("205/55 R16", "reťaze 205 55 16") is answered from the makers' lists of sizes:
 *     the products the size's own page shows, each card saying that it fits, and the link to that
 *     page (`answerTyreSize`). Which chain fits a tyre is never read from text. Beside words that
 *     ask for something else ("Thule 205/55 R16") the size is left out of the product search and
 *     the link to its page stands above the answer;
 *   - a car ("nosič Kuga", "Dachträger VW Golf 7") is answered with the car's own page, where its
 *     roof-rack sets are chosen by roof and bar. Unless the words name another shelf: "nosič
 *     bicyklov octavia" is a bike carrier, and the car is left out of that search;
 *   - a shelf ("strešný box", "Fahrradträger") puts that shelf's products first.
 *
 * ## Where the products come from, in this order
 *
 *   1. the shop's own index of the shelf, every word as typed (`shelf-index.ts`): the market's own
 *      language, ranked. When the roof racks themselves are wanted (for a car, or by the shelf's
 *      name beside a maker or a model), only the products whose own name carries the other words
 *      ("kit octavia"); the rest of what the index holds comes after Saleor's sets (3);
 *   2. Saleor's search with the same words: the roof-rack sets, which the index does not hold and
 *      which are found by a car, a maker or a code, the same in every language. Their text is
 *      Slovak, so the roof racks' name in the market's language is left out of a second try
 *      ("Dachträger Thule Golf" asks for "Thule Golf": every set is a roof rack);
 *   3. Saleor again with only the car's words, when a car was named ("Montagekit Golf" finds
 *      nothing in Slovak text, "Golf" does);
 *   4. a misspelt maker corrected (`brand-typos.ts`): the index, then Saleor, and the page says so;
 *   5. the index once more, forgiving a spelling mistake and then a missing word, and the page says
 *      that these are the closest products and not the answer;
 *   6. when all of that found nothing, or only (5): the same search with a misspelt car corrected
 *      ("octvia", "oktavia", "pasat"), and the page says which car it answered for.
 *
 * A later page continues the answer the first page gave: the `cursor` names it (`search-plan.ts`).
 */

/** The base slug of the shelf whose products are chosen by car. */
export const ROOF_RACK_SHELF = "stresne-nosice";

/** How every roof-rack set is named in the base language, which is the text Saleor's search reads. */
export const ROOF_RACK_SETS_TEXT = "strešný nosič";

export interface SearchAnswer {
	readonly result: SearchResult;
	/** The words the listed products answer; differs from what was typed when a note says why. */
	readonly shownQuery: string;
	/**
	 * `brand`: a misspelt maker was corrected. `car`: a misspelt car was (`shownQuery` names it).
	 * `closest`: nothing carries every word as typed, and the products shown are the nearest.
	 * `null`: the products answer the words.
	 */
	readonly note: "brand" | "car" | "closest" | null;
	/** The pages of the car the words name, when the search is for something chosen by car. */
	readonly vehicles: readonly VehicleShortcut[];
	/** The roof racks are asked for, or roof-rack sets are the answer, and no car is named: the page offers to choose one. */
	readonly askForVehicle: boolean;
	/** The page of the tyre size the words hold. */
	readonly tyre: { readonly label: string; readonly href: string } | null;
	/**
	 * A tyre size is all that was asked and the shop has nothing for it in this market: no product
	 * the lists name for it is on sale here, or no list holds the size. The size, and the shelf to
	 * look at instead. No product is listed: other chains would be an answer to another question.
	 */
	readonly tyreUnserved: { readonly label: string; readonly href: string } | null;
}

export interface SearchRequest {
	readonly query: string;
	readonly channel: string;
	readonly cursor?: string;
	readonly direction?: "forward" | "backward";
	readonly sortBy?: ShelfSort;
	/** Base slugs of the shelves the words name (`category-shortcuts.ts`), read by the page. */
	readonly namedShelves?: readonly string[];
	/** The words by which the query names the roof racks (`wordsNaming`), when it does. */
	readonly roofRackWords?: readonly string[];
}

/** The shop's product words per index and set of car names: computed once, on the first search. */
const PRODUCT_WORDS = new WeakMap<ShelfIndex, WeakMap<VehicleNames, Set<string>>>();

function productWordsFor(index: ShelfIndex, names: VehicleNames): Set<string> {
	let byNames = PRODUCT_WORDS.get(index);
	if (!byNames) {
		byNames = new WeakMap();
		PRODUCT_WORDS.set(index, byNames);
	}
	let words = byNames.get(names);
	if (!words) {
		words = productWordsOf(index.docs, names, index.language);
		byNames.set(names, words);
	}
	return words;
}

/**
 * The answer to a search: to the words as they were typed, and when those found nothing better
 * than a guess, to the same words with a misspelt car corrected ("octvia" → "octavia"). The page
 * says which car was meant (`note: "car"`), and the later pages of that answer carry the mark in
 * their cursor (`c.…`), so they continue the corrected search and not the typed one.
 */
export async function answerSearch(request: SearchRequest): Promise<SearchAnswer> {
	const cursor = parseSearchCursor(request.cursor);
	if (cursor.kind === "corrected") {
		const car = await carCorrected(request);
		// The names have changed since the link was made: the words as typed, from their first page.
		if (!car) return answerAsTyped({ ...request, cursor: undefined });
		return forCorrectedCar(await answerAsTyped({ ...request, query: car, cursor: cursor.inner }));
	}

	const typed = await answerAsTyped(request);
	const guessed = typed.result.products.length === 0 || typed.note === "closest";
	if (request.cursor || typed.result.unavailable || typed.vehicles.length > 0 || !guessed) return typed;
	// A tyre size the shop has nothing for is an answer, and none of its digits is a misspelt car.
	if (typed.tyreUnserved) return typed;

	const car = await carCorrected(request);
	if (!car) return typed;
	const answer = await answerAsTyped({ ...request, query: car });
	const answered =
		answer.vehicles.length > 0 || (answer.result.products.length > 0 && answer.note !== "closest");
	return answered ? forCorrectedCar(answer) : typed;
}

/** The typed words with a misspelt car corrected, or null when no word of them is one. */
async function carCorrected(request: SearchRequest): Promise<string | null> {
	const { query, channel } = request;
	const language =
		catalogLanguageForChannel(channel) ?? getLocaleFromChannel(channel).split("-")[0]!.toLowerCase();
	const [index, catalog] = await Promise.all([
		readShelfIndex(channel),
		readVehicleCatalog(channel).catch(() => null),
	]);
	if (!catalog) return null;
	return correctVehicleTypos(query, catalog.names, language, {
		productWords: index ? productWordsFor(index, catalog.names) : undefined,
	});
}

function forCorrectedCar(answer: SearchAnswer): SearchAnswer {
	const { nextCursor, prevCursor } = answer.result.pagination;
	return {
		...answer,
		note: "car",
		result: {
			...answer.result,
			pagination: {
				...answer.result.pagination,
				nextCursor: nextCursor ? correctedCursor(nextCursor) : undefined,
				prevCursor: prevCursor ? correctedCursor(prevCursor) : undefined,
			},
		},
	};
}

/**
 * The answer to the words as typed. When they hold a tyre size of the lists, every snow chain and
 * sock among the products says whether it fits that size, whichever search found it: the card, the
 * product's page and the size's page then give one verdict, and a chain that fits is added to the
 * cart with the size, as on the size's page.
 */
async function answerAsTyped(request: SearchRequest): Promise<SearchAnswer> {
	const answer = await answerWords(request);
	if (!answer.tyre || answer.result.products.length === 0) return answer;
	return {
		...answer,
		result: { ...answer.result, products: withTyreFit(answer.result.products, answer.tyre.label) },
	};
}

function withTyreFit(products: readonly SearchProduct[], size: string): SearchProduct[] {
	return products.map((product) =>
		product.card ? { ...product, card: attachTyreFit([product.card], size)[0] } : product,
	);
}

async function answerWords(request: SearchRequest): Promise<SearchAnswer> {
	const { query, channel, direction = "forward", sortBy = "relevance" } = request;
	const locale = getLocaleFromChannel(channel);
	const language = catalogLanguageForChannel(channel) ?? locale.split("-")[0]!.toLowerCase();
	const named = new Set(request.namedShelves ?? []);
	// The roof racks named beside another shelf are what the other thing is carried on ("nosič
	// bicyklov na strešný nosič", "strešný nosič na lyže"): the other shelf is the one asked for.
	if (named.size > 1) named.delete(ROOF_RACK_SHELF);
	let cursor = parseSearchCursor(request.cursor);
	// The mark of a corrected search is read by `answerSearch`; here its inner cursor arrives.
	if (cursor.kind === "corrected") cursor = { kind: "start" };

	// A tyre size, and the search without it.
	const sized = findTyreText(query);
	const sizeLabel = sized ? resolveTyreText(sized.text) : null;
	const sizePath = sizeLabel ? tyreSizePagePath(channel, sizeLabel) : null;
	const tyre = sizeLabel && sizePath ? { label: sizeLabel, href: marketHref(channel, sizePath) } : null;
	let productQuery = tyre && sized && sized.rest ? sized.rest : query;

	// A size no list holds, asked for alone and written as a size ("255/40 R19"; bare digits may be
	// a code): the shop has nothing to offer for it, and says so. A size searched for as words is
	// answered by the digits in a chain's text ("R16" listed the whole shelf, live 2026-12-13).
	if (sized && !sizeLabel && !sized.rest && /[/r]/i.test(sized.text)) {
		const unlisted = resolveTyreInput(sized.text);
		const shelf = tyreShelfPath(channel);
		if (unlisted && shelf) {
			return {
				vehicles: [],
				askForVehicle: false,
				tyre: null,
				tyreUnserved: { label: unlisted.label, href: marketHref(channel, shelf) },
				result: { products: [], pagination: { totalCount: 0 } },
				shownQuery: query,
				note: null,
			};
		}
	}

	// A car is a help beside the answer, never a reason to have none.
	const catalogRead = readVehicleCatalog(channel).catch((error: unknown) => {
		console.warn("[search] vehicle names left out:", error instanceof Error ? error.message : error);
		return null;
	});
	const index = await readShelfIndex(channel);

	// A later page of Saleor's answer continues what its first page chose, which was not this.
	if (tyre && sized && cursor.kind !== "saleor") {
		const fitted = await answerTyreSize(request, { tyre, rest: sized.rest }, index, named, language);
		if (fitted) return fitted;
	}

	const catalog = await catalogRead;

	// A car, and whether it is the roof racks that are wanted for it.
	const intent: VehicleIntent = catalog
		? readVehicleIntent(productQuery, catalog.names, language, {
				productWords: index ? productWordsFor(index, catalog.names) : undefined,
				// Request time: this page is rendered per search and reads its parameters first.
				currentYear: new Date().getFullYear(),
			})
		: NO_VEHICLE;
	const carNamed = intent.models.length > 0 || intent.makeIds.length > 0;
	const forRoofRacks = carNamed && (named.size === 0 || named.has(ROOF_RACK_SHELF));
	if (carNamed && !forRoofRacks)
		productQuery = withoutWords(productQuery, intent.words, language) || productQuery;
	const carWords = forRoofRacks ? onlyWords(productQuery, intent.words, language) : "";
	const racksNamed = named.size === 1 && named.has(ROOF_RACK_SHELF);
	const rackWords = new Set(racksNamed ? request.roofRackWords ?? [] : []);
	// What is asked of the sets beside being roof racks ("Dachträger Thule Golf" → "Thule Golf").
	// Nothing beside it ("roof rack"): the sets by the name Saleor's own text gives every one of
	// them, for a market whose shelf holds no bars or feet to list (the US and Canada sell the sets
	// only, and "roof rack" answered "No results" there, live 2026-11-27).
	const racksQuery =
		rackWords.size > 0 ? withoutWords(productQuery, rackWords, language) || ROOF_RACK_SETS_TEXT : "";

	const vehicles = forRoofRacks && catalog ? await vehicleShortcuts(channel, intent, catalog.tree) : [];
	const frame = {
		vehicles,
		askForVehicle: !carNamed && racksNamed,
		tyre,
		tyreUnserved: null,
	};

	const fromSaleor = async (variant: SaleorVariant, text: string, after?: string): Promise<SearchResult> => {
		const result = await searchProducts({
			query: text,
			channel,
			limit: SEARCH_PAGE_SIZE,
			cursor: after,
			direction: after ? direction : "forward",
			sortBy,
		});
		const { nextCursor, prevCursor } = result.pagination;
		return {
			...result,
			pagination: {
				...result.pagination,
				nextCursor: nextCursor ? saleorCursor(variant, nextCursor) : undefined,
				prevCursor: prevCursor ? saleorCursor(variant, prevCursor) : undefined,
			},
		};
	};
	const textOf = (variant: SaleorVariant): string =>
		variant === "racks"
			? racksQuery || productQuery
			: variant === "vehicle"
				? carWords || productQuery
				: variant === "brand"
					? correctBrandTypos(productQuery) ?? productQuery
					: productQuery;
	// The index holds every product of the market that is not a roof-rack set, so a page of Saleor's
	// answer with none of the index's products on it is a page of sets. Without a car they all look
	// alike ("wingbar" listed 6 601 cards named "Thule WingBar Edge", live 2026-11-27): the offer to
	// choose the car stands above them. Not above a few: a set found by its code is the answer.
	const onlySets = (result: SearchResult): boolean =>
		index !== null &&
		result.pagination.totalCount > SEARCH_PAGE_SIZE &&
		result.products.every((product) => !index.docs.some((doc) => doc.id === product.id));
	const saleorAnswer = (variant: SaleorVariant, result: SearchResult): SearchAnswer => ({
		...frame,
		askForVehicle: frame.askForVehicle || (!carNamed && onlySets(result)),
		result,
		// The roof racks' name left out changes nothing of what was asked: the sets are roof racks.
		shownQuery: variant === "full" || variant === "racks" ? query : textOf(variant),
		note: variant === "brand" ? "brand" : variant === "vehicle" ? "closest" : null,
	});
	const shelfAnswer = async (
		hits: readonly ShelfHit[],
		closest: boolean,
		offset: number,
	): Promise<SearchAnswer> => ({
		...frame,
		result: await shelfPage(channel, sortShelfHits(hits, sortBy, language), offset),
		shownQuery: query,
		note: closest ? "closest" : null,
	});
	const found = (result: SearchResult): boolean => !result.unavailable && result.products.length > 0;

	// A later page of Saleor's answer continues the search the first page chose.
	if (cursor.kind === "saleor") {
		return saleorAnswer(
			cursor.variant,
			await fromSaleor(cursor.variant, textOf(cursor.variant), cursor.cursor),
		);
	}
	// A later page of the index's answer, unless the index is gone (the process restarted): then
	// the search starts again from its first page.
	if (cursor.kind === "shelf" && !index) cursor = { kind: "start" };
	const offset = cursor.kind === "shelf" ? cursor.offset : 0;

	const exact = index ? searchShelf(index, productQuery, { preferRoots: named }).hits : [];
	// The roof racks themselves are wanted, for a car or by the shelf's name: they are the sets,
	// which Saleor holds. The index answers first only with products whose own NAME carries the
	// other words: "kit octavia" is the fitting kit, while "octavia" and "nosič Kuga" met the kits
	// by their category alone and listed two kits where the car has hundreds of sets, and "strešný
	// nosič thule" listed three bike carriers "na strešný nosič" (live, 2026-11-27). The shelf
	// named alone ("strešný nosič") stays with the index and the offer to choose a car.
	const besides = searchWords(
		withoutWords(withoutWords(productQuery, intent.words, language), rackWords, language),
		language,
	);
	const forSets = forRoofRacks || (racksNamed && besides.length > 0);
	// A maker says whose roof rack, not which part: "nordrive octavia" and "strešný nosič nordrive"
	// still ask for the sets, "strešný nosič pätky" and "kit octavia" for the part. The makers are
	// the shelf's as a whole, because the roof-rack parts carry theirs only in the name.
	const makers: ReadonlySet<string> = index?.makers ?? new Set<string>();
	const namesAPart = besides.some((word) => !makers.has(word));
	const first = !forSets
		? exact
		: namesAPart
			? exact.filter(
					(hit) =>
						(!racksNamed || hit.doc.rootCategorySlug === ROOF_RACK_SHELF) &&
						nameCarries(hit.doc, besides, language),
				)
			: [];
	if (first.length > 0) return shelfAnswer(first, false, offset);

	if (cursor.kind === "start") {
		const full = await fromSaleor("full", productQuery);
		if (full.unavailable || found(full)) return saleorAnswer("full", full);

		if (racksQuery && racksQuery !== productQuery) {
			const sets = await fromSaleor("racks", racksQuery);
			if (found(sets)) return saleorAnswer("racks", sets);
		}
		if (carWords && carWords !== productQuery && carWords !== racksQuery) {
			const byCar = await fromSaleor("vehicle", carWords);
			if (found(byCar)) return saleorAnswer("vehicle", byCar);
		}
	}
	// Saleor has no such set: what the index holds for the words after all (and the later pages
	// of that answer, which do not ask Saleor again).
	if (exact.length > 0) return shelfAnswer(exact, false, offset);

	// A misspelt maker: the index first, as for the maker spelt right, then Saleor. Outside the
	// block above, so that a later page of the index's answer finds the same products again.
	const corrected = correctBrandTypos(productQuery);
	if (corrected) {
		const spelt = index ? searchShelf(index, corrected, { preferRoots: named }).hits : [];
		if (spelt.length > 0) {
			return { ...(await shelfAnswer(spelt, false, offset)), shownQuery: corrected, note: "brand" };
		}
		if (cursor.kind === "start") {
			const byBrand = await fromSaleor("brand", corrected);
			if (found(byBrand)) return saleorAnswer("brand", byBrand);
		}
	}

	const closest = index
		? searchShelf(index, productQuery, { match: "closest", preferRoots: named }).hits
		: [];
	if (closest.length > 0) return shelfAnswer(closest, true, offset);

	return { ...frame, result: { products: [], pagination: { totalCount: 0 } }, shownQuery: query, note: null };
}

/** The list names a few dozen codes for a size at most; the size's own page reads as many in one answer. */
const SIZE_PRODUCTS_LIMIT = 100;

/**
 * A search that holds a tyre size of the lists, answered from the lists: the products the size's
 * own page shows.
 *
 * Which chain fits which tyre is the makers' lists' answer, never the text's. Saleor's search read
 * the size as words: "205 55 r16" found nothing, and "205/55 R16" listed every chain of the shelf,
 * half of the first page of them for other tyres (live, 2026-12-13, in the Czech and the German
 * shop too). So:
 *
 *   - the size alone ("205/55 R16", "2055516", "205/55 R16 91V") lists the products the lists name
 *     for it among those this market sells, in the order of the size's page;
 *   - the size beside other words ("reťaze 205/55 R16", "König 205/55 R16") lists those of them the
 *     other words find in the shop's own index. When the words find none of them they ask for
 *     something else, and the answer is `null`: they are searched as before, beside the link to
 *     the size's page.
 *
 * `null` too when the shelf cannot be read whole in this channel: nothing is claimed about the size.
 * A later page of the answer comes here again with the same words, so it continues the same list.
 */
async function answerTyreSize(
	request: SearchRequest,
	size: { readonly tyre: NonNullable<SearchAnswer["tyre"]>; readonly rest: string },
	index: ShelfIndex | null,
	named: ReadonlySet<string>,
	language: string,
): Promise<SearchAnswer | null> {
	const { query, channel, sortBy = "relevance" } = request;
	const cursor = parseSearchCursor(request.cursor);
	const offset = cursor.kind === "shelf" ? cursor.offset : 0;
	const frame = {
		vehicles: [],
		askForVehicle: false,
		tyre: size.tyre,
		tyreUnserved: null,
		shownQuery: query,
		note: null,
	} as const;
	const nothing: SearchResult = { products: [], pagination: { totalCount: 0 } };

	let offer: TyreShelfOffer | null;
	try {
		offer = await readTyreShelfOffer(channel);
	} catch (error) {
		console.warn("[search] tyre shelf not read:", error instanceof Error ? error.message : error);
		// The size alone has no other answer, and "nothing fits" would be a claim: the shop could not be asked.
		return size.rest ? null : { ...frame, result: { ...nothing, unavailable: true } };
	}
	if (!offer) return null;
	const fitting = tyreSizeProductIds(offer, size.tyre.label);

	if (!size.rest) {
		if (fitting.length === 0) {
			const shelf = tyreShelfPath(channel);
			return {
				...frame,
				tyreUnserved: shelf ? { label: size.tyre.label, href: marketHref(channel, shelf) } : null,
				result: nothing,
			};
		}
		return { ...frame, result: await sizePage(channel, fitting, sortBy, language, offset) };
	}

	if (!index || fitting.length === 0) return null;
	const found = new Set(searchShelf(index, size.rest, { preferRoots: named }).hits.map((hit) => hit.doc.id));
	const asked = fitting.filter((id) => found.has(id));
	if (asked.length === 0) return null;
	return { ...frame, result: await sizePage(channel, asked, sortBy, language, offset) };
}

/**
 * One page of a size's products, as cards read fresh from Saleor. All of them are read at once (a
 * size has few) and put in the order of the size's page, which is by what a card says: chains
 * before socks, the cheapest first. The other orders the page offers are by price and by name;
 * "newest" has nothing to go by here and keeps the size page's order.
 */
async function sizePage(
	channel: string,
	productIds: readonly string[],
	sortBy: ShelfSort,
	language: string,
	from: number,
): Promise<SearchResult> {
	const ids = productIds.slice(0, SIZE_PRODUCTS_LIMIT);
	const result = await executePublicGraphQL(SearchProductsByIdsDocument, {
		variables: {
			ids,
			channel,
			first: ids.length,
			lang: getLocaleConfigByLocale(getLocaleFromChannel(channel)).graphqlLanguageCode,
		},
		revalidate: 60,
	});
	if (!result.ok) {
		logUpstreamError("search-cards", upstreamError(result), { channel });
		return { products: [], pagination: { totalCount: 0 }, unavailable: true };
	}

	const { products } = toSearchProducts(
		(result.data.products?.edges ?? []).map(({ node }) => node),
		channel,
	);
	const sorted = sortSizeProducts(products, sortBy, language);
	// Past the end (an old link, a shorter answer since): the last page there is.
	const lastStart = Math.max(0, Math.floor((sorted.length - 1) / SEARCH_PAGE_SIZE) * SEARCH_PAGE_SIZE);
	const offset = Math.min(Math.max(0, from), lastStart);

	return {
		products: sorted.slice(offset, offset + SEARCH_PAGE_SIZE),
		pagination: {
			totalCount: sorted.length,
			hasNextPage: offset + SEARCH_PAGE_SIZE < sorted.length,
			hasPreviousPage: offset > 0,
			nextCursor: shelfCursor(offset + SEARCH_PAGE_SIZE),
			prevCursor: shelfCursor(offset - SEARCH_PAGE_SIZE),
		},
	};
}

function sortSizeProducts(
	products: readonly SearchProduct[],
	sortBy: ShelfSort,
	language: string,
): SearchProduct[] {
	switch (sortBy) {
		case "price-asc":
			return [...products].sort((a, b) => a.price - b.price);
		case "price-desc":
			return [...products].sort((a, b) => b.price - a.price);
		case "name":
			return [...products].sort((a, b) => a.name.localeCompare(b.name, language, { numeric: true }));
		default:
			return inTyrePageOrder(
				products.map((product) => ({
					product,
					productCode: product.card?.productCode,
					price: product.price,
				})),
			).map(({ product }) => product);
	}
}

/** One page of the index's answer, as cards read fresh from Saleor in the index's order. */
async function shelfPage(channel: string, hits: readonly ShelfHit[], from: number): Promise<SearchResult> {
	// Past the end (an old link, a shorter answer since): the last page there is.
	const lastStart = Math.max(0, Math.floor((hits.length - 1) / SEARCH_PAGE_SIZE) * SEARCH_PAGE_SIZE);
	const offset = Math.min(Math.max(0, from), lastStart);
	const ids = hits.slice(offset, offset + SEARCH_PAGE_SIZE).map((hit) => hit.doc.id);

	const result = await executePublicGraphQL(SearchProductsByIdsDocument, {
		variables: {
			ids,
			channel,
			first: ids.length,
			lang: getLocaleConfigByLocale(getLocaleFromChannel(channel)).graphqlLanguageCode,
		},
		revalidate: 60,
	});
	if (!result.ok) {
		logUpstreamError("search-cards", upstreamError(result), { channel });
		return { products: [], pagination: { totalCount: 0 }, unavailable: true };
	}

	const { products } = toSearchProducts(
		(result.data.products?.edges ?? []).map(({ node }) => node),
		channel,
	);
	const place = new Map(ids.map((id, position) => [id, position]));
	products.sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0));

	return {
		products,
		pagination: {
			totalCount: hits.length,
			hasNextPage: offset + SEARCH_PAGE_SIZE < hits.length,
			hasPreviousPage: offset > 0,
			nextCursor: shelfCursor(offset + SEARCH_PAGE_SIZE),
			prevCursor: shelfCursor(offset - SEARCH_PAGE_SIZE),
		},
	};
}
