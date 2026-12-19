/**
 * The vehicle answers a page is narrowed to, carried in its ADDRESS.
 *
 * `/sk/stresne-nosice/ford/kuga/dfk?year=2024&roof=flush-rails` shows the sets of that generation
 * made for 2024 and for flush rails, to whoever opens it: the address is the whole state, so it can
 * be saved, sent to somebody and opened in another browser (owner, 2026-11-27). Nothing here reads
 * the visitor's garage. The page without parameters stays what it was and stays the canonical one;
 * the parameters only choose which of its sets are shown.
 *
 * Besides the year and the roof, the address carries the other answers the selector asked: doors,
 * glass roof, roof height, body and the month of manufacture (2026-12-19). Without them a shopper who
 * said "three doors" was shown the five-door sets too, with a one-click add on each (VW Polo 6R, 2012:
 * 30 sets instead of 8). An answer narrows the list by the resolver's own comparison
 * (`matchQualifiers`, `matchWindow`); whether a set may be added from its card is the resolver's
 * verdict for the whole selection (`vehicle-page-fit.ts`), never this narrowing.
 *
 * Pure and free of `server-only`: the page, the selector's destination and the tests share it.
 */

import {
	BODY_TYPES,
	GLASS_ROOF_VALUES,
	ROOF_HEIGHT_VALUES,
	ROOF_TYPES,
	matchWindow,
	type FitmentApplication,
	type RoofType,
	type VehicleSelection,
} from "./contract";
import { matchQualifiers } from "./resolve";

/** The orders a vehicle page can be read in, named as the category listing names them (`?sort=`). */
export const VIEW_SORTS = ["price_asc", "price_desc"] as const;
export type ViewSort = (typeof VIEW_SORTS)[number];

/** The answers besides the year and the roof. Absent = not answered (or "Neviem"): never filled in here. */
export type ViewAnswers = Pick<
	VehicleSelection,
	"doors" | "glassRoof" | "roofHeight" | "bodyType" | "manufactureMonth"
>;

/**
 * The address of a confirmed selection: the year, the roof and every other answer the shopper GAVE.
 * Pass the answers as given, not as filled in: a value the generation settles by itself (its only body,
 * its only number of doors) is settled again by the page (`settleView`), so the address need not say it.
 */
export function viewForSelection({
	year,
	roofType,
	doors,
	glassRoof,
	roofHeight,
	bodyType,
	manufactureMonth,
}: Pick<VehicleSelection, "year" | "roofType"> & Partial<ViewAnswers>): VehicleView {
	return {
		year,
		roof: roofType ?? null,
		...(doors !== undefined ? { doors } : {}),
		...(glassRoof ? { glassRoof } : {}),
		...(roofHeight ? { roofHeight } : {}),
		...(bodyType ? { bodyType } : {}),
		...(manufactureMonth ? { manufactureMonth } : {}),
	};
}

export type VehicleView = ViewAnswers & {
	year: number | null;
	roof: RoofType | null;
	/** The maker the list is narrowed to, as `brandKey` spells it. Absent and null are the same: every maker. */
	brand?: string | null;
	/** Absent and null are the same: the page's own order. */
	sort?: ViewSort | null;
};

/** What a page parameter can arrive as (`searchParams`). */
export type ViewSearch = Readonly<Record<string, string | readonly string[] | undefined>>;

/** The production years of the generation the page is about. */
export type ProductionSpan = { from?: number | null; to?: number | null };

const first = (value: string | readonly string[] | undefined): string | undefined =>
	typeof value === "string" ? value : value?.[0];

/**
 * A maker's name as the address spells it: "Green Valley" is `green-valley`, "Pro-USER" is
 * `pro-user`. Made from the name the catalogue gives the set, so a maker needs no table here.
 */
export function brandKey(name: string): string {
	return name
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

const BRAND_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The last year a generation still in production is asked about: next year, as in the selector. */
export function lastYearOf(span: ProductionSpan, currentYear: number): number {
	return span.to ?? currentYear + 1;
}

/**
 * Read `?year=`, `?roof=`, `?doors=`, `?glassRoof=`, `?roofHeight=`, `?bodyType=`, `?month=`, `?brand=`
 * and `?sort=`. Whether an answer is one THIS generation asks is the page's to settle (`settleView`). Anything that is not a year of this generation, not a
 * roof type the dataset knows, not spelled like a maker or not an order the page has is dropped without a
 * word: a mistyped address shows the whole page, never an error and never an empty list for a year the
 * car was not built in. Whether the page HAS a set of that maker is the list's to say: it knows the sets.
 */
export function parseVehicleView(search: ViewSearch, span: ProductionSpan, currentYear: number): VehicleView {
	const rawYear = first(search.year);
	const year = rawYear && /^\d{4}$/.test(rawYear) ? Number(rawYear) : null;
	const rawRoof = first(search.roof);
	const inSpan =
		year !== null && (span.from == null || year >= span.from) && year <= lastYearOf(span, currentYear);
	const rawDoors = first(search.doors) ?? "";
	const month = first(search.month) ?? "";
	const rawBrand = first(search.brand) ?? "";
	const rawSort = first(search.sort);
	return {
		year: inSpan ? year : null,
		doors: /^[1-7]$/.test(rawDoors) ? Number(rawDoors) : undefined,
		glassRoof: GLASS_ROOF_VALUES.find((value) => value === first(search.glassRoof)),
		roofHeight: ROOF_HEIGHT_VALUES.find((value) => value === first(search.roofHeight)),
		bodyType: BODY_TYPES.find((value) => value === first(search.bodyType)),
		manufactureMonth: inSpan && /^(?:[1-9]|1[0-2])$/.test(month) ? Number(month) : undefined,
		roof: (ROOF_TYPES as readonly string[]).includes(rawRoof ?? "") ? (rawRoof as RoofType) : null,
		brand: rawBrand.length <= 40 && BRAND_KEY.test(rawBrand) ? rawBrand : null,
		sort: (VIEW_SORTS as readonly string[]).includes(rawSort ?? "") ? (rawSort as ViewSort) : null,
	};
}

/** The query string of a view, always in one order: "" for the whole page. */
export function vehicleViewQuery(view: VehicleView): string {
	const params = new URLSearchParams();
	if (view.year !== null) params.set("year", String(view.year));
	if (view.roof !== null) params.set("roof", view.roof);
	if (view.doors !== undefined) params.set("doors", String(view.doors));
	if (view.glassRoof) params.set("glassRoof", view.glassRoof);
	if (view.roofHeight) params.set("roofHeight", view.roofHeight);
	if (view.bodyType) params.set("bodyType", view.bodyType);
	if (view.year !== null && view.manufactureMonth) params.set("month", String(view.manufactureMonth));
	if (view.brand) params.set("brand", view.brand);
	if (view.sort) params.set("sort", view.sort);
	const query = params.toString();
	return query ? `?${query}` : "";
}

/**
 * The applications a year leaves: every row whose window the year is not outside of. A boundary year
 * whose month decides stays in, as it does in the selector's roof question (`roofChoicesOnOffer`):
 * that set is still shown, and its page says which month it starts in.
 *
 * A negative row is kept whatever its window. It names no set of its own, and what it says about a
 * product is the resolver's business on the product page.
 */
export function applicationsForYear<T extends Pick<FitmentApplication, "window" | "negative">>(
	applications: readonly T[],
	year: number | null,
): T[] {
	if (year === null) return [...applications];
	return applications.filter(
		(application) => application.negative || matchWindow(application.window, year) !== "out",
	);
}

/**
 * The years the page offers to narrow to, newest first: the years of the generation in which at
 * least one of its positive applications is on offer. A year with nothing is not offered, so the
 * control cannot lead to an empty list by itself.
 */
export function yearsOnOffer(
	applications: readonly Pick<FitmentApplication, "window" | "negative">[],
	span: ProductionSpan,
	currentYear: number,
): number[] {
	const positive = applications.filter((application) => !application.negative);
	if (positive.length === 0) return [];
	const from = span.from ?? Math.min(...positive.map((application) => application.window.from.year));
	const years: number[] = [];
	for (let year = lastYearOf(span, currentYear); year >= from; year -= 1) {
		if (positive.some((application) => matchWindow(application.window, year) !== "out")) years.push(year);
	}
	return years;
}

/**
 * The applications the address's answers leave, before Saleor is asked and the roofs and makers are
 * counted. Each application is judged on its own, against every answer at once: a set reached through
 * a three-door application and a five-door one stays for a three-door car through the first, never by
 * pairing the doors of one with the window of the other.
 *
 * The roof is not compared here: the list still counts the other roofs for its roof links. An
 * unanswered question leaves the application in (the shopper may browse it), and that is all it does:
 * it is not a fit and it does not open the card's add button. A negative row is kept, as above.
 */
export function applicationsForView(rows: readonly FitmentApplication[], view: VehicleView) {
	return applicationsForYear(rows, view.year).filter(
		(row) =>
			row.negative ||
			(matchQualifiers(row.qualifiers, view) !== "miss" &&
				(view.year === null ||
					!view.manufactureMonth ||
					matchWindow(row.window, view.year, view.manufactureMonth) !== "out")),
	);
}
