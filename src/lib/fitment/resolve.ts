/**
 * Fitment resolution — pure, deterministic, no I/O.
 *
 * Every rule that decides whether a customer is told "this fits" lives here, in one
 * place, so that the PDP box, the PLP filter and the configurator cannot drift apart
 * and answer the same question differently.
 *
 * The asymmetry is deliberate and is the whole point of the module:
 *
 *   Saying YES is expensive. It needs a `verified` row covering the ENTIRE selection.
 *   Saying NO is expensive too. It needs explicit negative evidence, or a dataset that
 *   guarantees complete coverage for that make.
 *   Saying "we don't know" is cheap, and is therefore the default.
 *
 * A missing row in a partial index is UNKNOWN. A provider outage is UNKNOWN's cousin
 * PROVIDER_UNAVAILABLE. Neither is ever NO_FIT — telling a customer nothing fits their
 * car when we simply have no data is the single worst thing this feature can do.
 */

import {
	CONFIGURATOR_PRODUCT_KIND,
	isFitmentOfferable,
	isMonthDependentOffer,
	matchWindow,
	type QaStatus,
	type WindowMatch,
	type FitmentApplication,
	type FitmentCondition,
	type FitmentCoverageLevel,
	type FitmentDataset,
	type FitmentProductRef,
	type FitmentQualifiers,
	type FitmentResult,
	type FitmentVerdict,
	type GlassRoof,
	type MadeFor,
	type RoofHeight,
	type VersionKey,
	isInconclusiveVerdict,
	type ProductKind,
	type VehicleSelection,
} from "./contract";

const DAY_MS = 24 * 60 * 60 * 1000;

function emptyResult(verdict: FitmentVerdict, reason: string, dataset: FitmentDataset | null): FitmentResult {
	return {
		verdict,
		coverage: "partial",
		// No product judged, so no evidence to carry. Every caller must treat a null
		// here as "not offerable" rather than as "no objection".
		product: null,
		matched: [],
		conditions: [],
		dataset: dataset
			? {
					datasetVersion: dataset.datasetVersion,
					generatedAt: dataset.generatedAt,
					schemaVersion: dataset.schemaVersion,
				}
			: null,
		reason,
	};
}

/**
 * The reason for "this car has no row for this offer, and no make is complete". `intended-for.ts`
 * reads it back: the offer's own applications are shown instead of an empty "we do not know".
 */
export const ABSENT_UNDER_PARTIAL_COVERAGE = "absent-under-partial-coverage";

/** A dataset past `validUntil`, or older than `staleAfterDays`, may not answer YES. */
export function isDatasetStale(dataset: FitmentDataset, now: number): boolean {
	if (dataset.validity.validUntil) {
		const until = Date.parse(dataset.validity.validUntil);
		if (Number.isFinite(until) && now > until) return true;
	}
	const generated = Date.parse(dataset.generatedAt);
	if (!Number.isFinite(generated)) return true;
	return now - generated > dataset.validity.staleAfterDays * DAY_MS;
}

/**
 * Does the customer's vehicle fall inside this application's window?
 *
 * Delegates to `matchWindow`, which is where the inclusive boundaries and the
 * three-valued answer live. The third value is the reason this is not a boolean any
 * more: on a boundary year of a month-precise window, the year alone does not decide,
 * and the honest move is to ask for the month rather than round it either way.
 */
function windowMatches(application: FitmentApplication, selection: VehicleSelection): WindowMatch {
	return matchWindow(application.window, selection.year, selection.manufactureMonth);
}

type QualifierMatch = "match" | "miss" | "undecidable";

/**
 * Compare one qualifier the application constrains against the customer's answer.
 *
 * The third outcome is the important one: if the application is specific about the roof
 * type and the customer has not told us their roof type, we have not established a fit
 * and we have not ruled one out. That is AMBIGUOUS, and the UI must ask rather than
 * guess — picking a roof type for the customer is how someone ends up with feet that
 * do not attach to their car.
 */
function matchQualifier<T>(constrained: T[] | undefined, answer: T | undefined): QualifierMatch {
	if (constrained === undefined || constrained.length === 0) return "match";
	if (answer === undefined) return "undecidable";
	return constrained.includes(answer) ? "match" : "miss";
}

type VehicleAnswers = Pick<VehicleSelection, "bodyType" | "doors" | "roofType" | "glassRoof" | "roofHeight">;

export function matchQualifiers(qualifiers: FitmentQualifiers, selection: VehicleAnswers): QualifierMatch {
	return matchQualifiersDetailed(qualifiers, selection).outcome;
}

/**
 * The same comparison, with the part the versions of the car play kept apart.
 *
 * `glassRoof`, `roofHeight` and `doors` are not like the other qualifiers: they say which version of ONE
 * car a set was made for. CFM names doors only on a reviewed row whose source gives the set to one of the
 * bodies a generation was built with (the four-door L200 Double Cab, not the two-door Club Cab; a Polo with
 * three doors, not five). A miss on them is therefore not an absence of data but a statement ("this set is
 * for the four-door car"), and an unanswered one is a question the shopper can be asked by name.
 *
 *   - `missed`: the versions the shopper answered and the application is not made for — empty when it misses
 *     on anything else too (another roof type or body), because then it says nothing about this car. An
 *     unanswered roof type does not matter: no roof turns the other version's set into this one's.
 *     This is what `resolveFitment` may call NO_FIT without a complete make.
 *   - `unanswered`: the versions the application constrains and the shopper has not answered.
 */
function matchQualifiersDetailed(
	qualifiers: FitmentQualifiers,
	selection: VehicleAnswers,
): { outcome: QualifierMatch; missed: VersionKey[]; unanswered: VersionKey[] } {
	const others: QualifierMatch[] = [
		matchQualifier(qualifiers.roofTypes, selection.roofType),
		matchQualifier(qualifiers.bodyTypes, selection.bodyType),
	];
	const versions: [VersionKey, QualifierMatch][] = [
		["glassRoof", matchQualifier<GlassRoof>(qualifiers.glassRoof, selection.glassRoof)],
		["roofHeight", matchQualifier<RoofHeight>(qualifiers.roofHeight, selection.roofHeight)],
		["doors", matchQualifier(qualifiers.doors, selection.doors)],
	];
	const keysWhere = (match: QualifierMatch) => versions.filter(([, m]) => m === match).map(([key]) => key);
	const outcomes = [...others, ...versions.map(([, m]) => m)];
	if (outcomes.includes("miss")) {
		return { outcome: "miss", missed: others.includes("miss") ? [] : keysWhere("miss"), unanswered: [] };
	}
	if (outcomes.includes("undecidable")) {
		return { outcome: "undecidable", missed: [], unanswered: keysWhere("undecidable") };
	}
	return { outcome: "match", missed: [], unanswered: [] };
}

/** An application of the set that holds for this car in everything but the version: which versions it misses. */
type VersionMiss = { qualifiers: FitmentQualifiers; missed: VersionKey[] };

/** What the set is made for where the car misses it, as its own applications state it: each value once, in order. */
function versionsMadeFor(misses: readonly VersionMiss[]): MadeFor {
	const glass = new Set<GlassRoof>();
	const height = new Set<RoofHeight>();
	const doors = new Set<number>();
	for (const { qualifiers, missed } of misses) {
		if (missed.includes("glassRoof")) for (const value of qualifiers.glassRoof ?? []) glass.add(value);
		if (missed.includes("roofHeight")) for (const value of qualifiers.roofHeight ?? []) height.add(value);
		if (missed.includes("doors")) for (const value of qualifiers.doors ?? []) doors.add(value);
	}
	return {
		...(glass.size > 0 ? { glassRoof: (["with", "without"] as const).filter((v) => glass.has(v)) } : {}),
		...(height.size > 0 ? { roofHeight: (["standard", "high"] as const).filter((v) => height.has(v)) } : {}),
		...(doors.size > 0 ? { doors: [...doors].sort((a, b) => a - b) } : {}),
	};
}

/**
 * The conditions of the matched applications, each stated once.
 *
 * Identity is the code AND its words, never the code alone: a van's applications differ in exactly one
 * condition, `van-version` ("length L2, roof H1" in one application, "length L3, roof H2" in the next), and a
 * set that suits several versions is matched through several applications. Keyed by code, the first version
 * stayed and the others vanished — the page then said the set was meant for one version only. The words are
 * compared as written in the source (`text` by locale), so the same restriction carried by two applications
 * is still stated once.
 */
function dedupeConditions(applications: FitmentApplication[]): FitmentCondition[] {
	const seen = new Map<string, FitmentCondition>();
	for (const application of applications) {
		for (const condition of application.conditions) {
			const text = condition.text
				? Object.entries(condition.text).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
				: [];
			const key = JSON.stringify([condition.code, text]);
			if (!seen.has(key)) seen.set(key, condition);
		}
	}
	return [...seen.values()];
}

/**
 * The answer for a product whose only open question is the manufacture month: the same evidence
 * ladder as a certain fit, ending in `MAY_FIT_BY_MONTH` instead of a fit. `null` when the product
 * would not be offerable even with the month (a held, disputed or unreviewed row, evidence that is
 * neither verified nor the manufacturer's own list, no named product): the caller then keeps the
 * plain question.
 *
 * It needs a named product, as a fit does: a vehicle-level "something may fit" is not a claim this
 * feature makes — `resolveVehicleOutcome` asks product by product.
 */
function resolveMonthDependent(
	dataset: FitmentDataset,
	applications: FitmentApplication[],
	coverage: FitmentCoverageLevel,
	options: ResolveOptions,
): FitmentResult | null {
	if (!options.saleorProductId) return null;
	const isOffer = (p: FitmentProductRef) =>
		p.saleorProductId === options.saleorProductId &&
		(options.saleorVariantId === undefined || p.saleorVariantId === options.saleorVariantId);
	const refs = applications
		.map((a) => a.products.find(isOffer))
		.filter((r): r is NonNullable<typeof r> => Boolean(r));
	const worst = pickWorstRef(refs);
	if (!worst || worst.qaStatus !== "accepted") return null;
	const standsBehind =
		worst.verification === "cfm-verified" || worst.evidence.kind === "manufacturer-application";
	if (!standsBehind) return null;
	return {
		verdict: "MAY_FIT_BY_MONTH",
		coverage,
		product: {
			evidence: worst.evidence,
			qaStatus: worst.qaStatus,
			verification: worst.verification,
			eligibility: worst.eligibility,
		},
		matched: applications,
		conditions: dedupeConditions(applications),
		dataset: {
			datasetVersion: dataset.datasetVersion,
			generatedAt: dataset.generatedAt,
			schemaVersion: dataset.schemaVersion,
		},
		reason: "manufacture-month-required",
	};
}

export type ResolveOptions = {
	/** Restrict to applications offering this product. Used by the PDP. */
	saleorProductId?: string;
	/**
	 * And to this exact variant of it — the one on the page or in the cart line. A claim the
	 * source makes for one variant is never carried over to a sibling: `saleorVariantId` is
	 * "the exact variant that is purchasable" (`FitmentProductRef`). Omitted, the product
	 * answers for all its variants, as before. Every product in the 2026-09-15 export has one
	 * variant, and Saleor's matches the dataset's for all 9 157 published (checked 2026-09-27).
	 */
	saleorVariantId?: string;
	/** A product the catalogue marks as fitting every vehicle. */
	universal?: boolean;
	/** Injected for determinism in tests. */
	now?: number;
};

/**
 * Resolve one selection against one dataset.
 *
 * `dataset === null` means the provider could not be reached. That is reported as
 * PROVIDER_UNAVAILABLE and never as NO_FIT.
 */
export function resolveFitment(
	dataset: FitmentDataset | null,
	selection: VehicleSelection | null,
	options: ResolveOptions = {},
): FitmentResult {
	const now = options.now ?? Date.now();

	if (!dataset) return emptyResult("PROVIDER_UNAVAILABLE", "provider-unavailable", null);

	// A universal product is universal whether or not a car is selected. It still gets
	// its conditions rendered: "fits every car" is not "needs no crossbars".
	if (options.universal) {
		return { ...emptyResult("UNIVERSAL", "universal-product", dataset), coverage: "complete" };
	}

	if (!selection) return emptyResult("NO_VEHICLE_SELECTED", "no-vehicle-selected", dataset);

	if (isDatasetStale(dataset, now)) return emptyResult("STALE", "dataset-stale", dataset);

	const coverageComplete = dataset.coverage.completeForMakeIds.includes(selection.makeId);
	const coverage = coverageComplete ? "complete" : "partial";

	const forGeneration = dataset.applications.filter((a) => a.generationId === selection.generationId);
	const isOffer = (p: FitmentProductRef) =>
		p.saleorProductId === options.saleorProductId &&
		(options.saleorVariantId === undefined || p.saleorVariantId === options.saleorVariantId);
	const relevant = options.saleorProductId
		? forGeneration.filter((a) => a.products.some(isOffer))
		: forGeneration;

	const positives: FitmentApplication[] = [];
	const negatives: FitmentApplication[] = [];
	let undecidable = false;
	/** What an application needs to know about the version of the car and the shopper has not answered. */
	const unansweredVersions = new Set<VersionKey>();
	/**
	 * Applications of this product that cover the shopper's year and every other answer, and miss on
	 * the version of the car only: the set exists, for the other version of this car.
	 */
	const versionMisses: VersionMiss[] = [];
	/** A window that only the manufacture month can settle. */
	let needsMonth = false;
	/**
	 * Applications that WOULD match if the month were known: every other test (qualifiers
	 * included) passed, only the month is missing. Kept apart from `positives` so that nothing
	 * downstream can mistake them for a fit.
	 */
	const monthPositives: FitmentApplication[] = [];
	let monthNegative = false;

	for (const application of relevant) {
		const window = windowMatches(application, selection);
		if (window === "out") continue;
		if (window === "needs-detail") {
			needsMonth = true;
			const qualifier = matchQualifiers(application.qualifiers, selection);
			if (qualifier === "match") {
				if (application.negative) monthNegative = true;
				else monthPositives.push(application);
			}
			continue;
		}
		const detailed = matchQualifiersDetailed(application.qualifiers, selection);
		if (detailed.outcome === "miss") {
			if (detailed.missed.length > 0 && !application.negative) {
				versionMisses.push({ qualifiers: application.qualifiers, missed: detailed.missed });
			}
			continue;
		}
		if (detailed.outcome === "undecidable") {
			undecidable = true;
			for (const key of detailed.unanswered) unansweredVersions.add(key);
			continue;
		}
		(application.negative ? negatives : positives).push(application);
	}

	// A source that both affirms and denies the same selection has not been resolved
	// upstream. Presenting either half would be presenting a coin flip as a fact.
	if (positives.length > 0 && negatives.length > 0) {
		return { ...emptyResult("AMBIGUOUS", "positive-and-negative-rows", dataset), coverage };
	}

	if (positives.length > 0) {
		const conditions = dedupeConditions(positives);
		const provenance = {
			datasetVersion: dataset.datasetVersion,
			generatedAt: dataset.generatedAt,
			schemaVersion: dataset.schemaVersion,
		};

		// Without a named product there is no evidence block to judge, and a
		// vehicle-level "something fits" claim is not one this feature makes. The
		// per-product callers below are where an offer can come from.
		if (!options.saleorProductId) {
			return {
				verdict: "UNKNOWN",
				coverage,
				product: null,
				matched: positives,
				conditions,
				dataset: provenance,
				reason: "no-product-named",
			};
		}

		const refs = positives
			.map((a) => a.products.find(isOffer))
			.filter((r): r is NonNullable<typeof r> => Boolean(r));

		// Evidence lives on the PRODUCT, so a row disputed for this product is disputed
		// here even when the application around it is clean and carries other products
		// that are not.
		const worst = pickWorstRef(refs);
		if (!worst) {
			return { ...emptyResult("UNKNOWN", "product-ref-missing", dataset), coverage };
		}
		const product = {
			evidence: worst.evidence,
			qaStatus: worst.qaStatus,
			verification: worst.verification,
			eligibility: worst.eligibility,
		};
		const result = (verdict: FitmentVerdict, reason: string): FitmentResult => ({
			verdict,
			coverage,
			product,
			matched: positives,
			conditions,
			dataset: provenance,
			reason,
		});

		if (worst.qaStatus === "conflict") return result("AMBIGUOUS", "qa-conflict");
		// `hold`, `unreviewed` and `rejected` are all "we cannot stand behind this",
		// which is not the same as "it does not fit" — the shopper is told we cannot
		// confirm it, never that their car is wrong.
		if (worst.qaStatus !== "accepted") return result("UNKNOWN", `qa-${worst.qaStatus}`);
		if (worst.verification === "cfm-verified") return result("VERIFIED_FIT", "cfm-verified");
		// The manufacturer's own application list, and nothing more. Offerable, and it
		// must say exactly that. A `derived` row is NOT the manufacturer's word and does
		// not get to borrow the phrase.
		if (worst.evidence.kind === "manufacturer-application") {
			return result("MANUFACTURER_FIT", "manufacturer-declared");
		}
		return result("UNKNOWN", `unverified-evidence:${worst.evidence.kind}`);
	}

	// An unanswered qualifier outranks an absent row: we should ask the question before
	// concluding anything, including "no".
	if (undecidable) {
		return {
			...emptyResult("AMBIGUOUS", "qualifier-not-answered", dataset),
			coverage,
			...(unansweredVersions.size > 0 ? { variant: { ask: [...unansweredVersions] } } : {}),
		};
	}

	// A window we could have matched if the shopper had told us their month. Never rounded into a
	// yes or a no, and — since 2026-11-07 — never a reason to hide the product either: where the
	// month is the ONLY thing missing and the source would stand behind the row, the answer is
	// "may fit, depending on the month" (`MAY_FIT_BY_MONTH`), carrying the windows so the surface
	// can say from which month the set is valid.
	if (needsMonth) {
		const mayFit =
			monthPositives.length > 0 && !monthNegative && negatives.length === 0
				? resolveMonthDependent(dataset, monthPositives, coverage, options)
				: null;
		return mayFit ?? { ...emptyResult("NEEDS_DETAIL", "manufacture-month-required", dataset), coverage };
	}

	if (negatives.length > 0) {
		return {
			...emptyResult("NO_FIT", "explicit-negative-row", dataset),
			coverage,
			conditions: dedupeConditions(negatives),
		};
	}

	// The set is documented for the OTHER version of this very car (the one with, or without, a glass
	// roof; the high or the standard roof; four doors or two). That is not an absence: the source names this
	// product, for this generation and these years, and says which version it is for. The shopper answered,
	// and the answer is the other one. Only for a named product: a vehicle-level question has no set to speak
	// for.
	if (versionMisses.length > 0 && options.saleorProductId) {
		return {
			...emptyResult("NO_FIT", "other-version", dataset),
			coverage,
			variant: { madeFor: versionsMadeFor(versionMisses) },
		};
	}

	// The one place absence is allowed to mean "no".
	if (coverageComplete) {
		return { ...emptyResult("NO_FIT", "absent-under-complete-coverage", dataset), coverage };
	}

	// `intended-for.ts` reads this reason back: the offer's own applications are what the
	// shopper is shown instead of an empty "we do not know".
	return { ...emptyResult("UNKNOWN", ABSENT_UNDER_PARTIAL_COVERAGE, dataset), coverage };
}

/**
 * The least favourable of a product's rows across the matching applications.
 *
 * One product can be reachable through several application rows for the same vehicle,
 * and they need not agree. Taking the best of them would let a clean row launder a
 * disputed one — exactly the laundering that moving evidence onto the product was
 * meant to stop, reintroduced one level up.
 */
const QA_ORDER: Record<QaStatus, number> = {
	conflict: 0,
	rejected: 1,
	hold: 2,
	unreviewed: 3,
	accepted: 4,
};

function pickWorstRef(refs: FitmentProductRef[]): FitmentProductRef | null {
	let worst: FitmentProductRef | null = null;
	for (const ref of refs) {
		if (!worst) {
			worst = ref;
			continue;
		}
		if (QA_ORDER[ref.qaStatus] < QA_ORDER[worst.qaStatus]) worst = ref;
		else if (QA_ORDER[ref.qaStatus] === QA_ORDER[worst.qaStatus] && !ref.eligibility.sellable) worst = ref;
	}
	return worst;
}

/**
 * Every product the dataset has any application row for, restricted to one kind.
 *
 * This is the candidate set, not an answer. Kind-filtering happens HERE rather than
 * after resolution so that a roof box can never reach the offer list even if a row
 * mistakenly points at one.
 */
export function candidateProductRefs(
	dataset: FitmentDataset | null,
	selection: VehicleSelection | null,
	kind: ProductKind = CONFIGURATOR_PRODUCT_KIND,
): FitmentProductRef[] {
	if (!dataset || !selection) return [];
	const seen = new Set<string>();
	const refs: FitmentProductRef[] = [];
	for (const application of dataset.applications) {
		if (application.generationId !== selection.generationId) continue;
		for (const ref of application.products) {
			if (ref.productKind !== kind) continue;
			if (seen.has(ref.saleorProductId)) continue;
			seen.add(ref.saleorProductId);
			refs.push(ref);
		}
	}
	return refs;
}

export type ProductOutcome = {
	ref: FitmentProductRef;
	result: FitmentResult;
};

/**
 * Resolve EVERY candidate independently, then report them together.
 *
 * The independence is the point, and it is what the first version got wrong. Resolving
 * the whole vehicle in one pass merged rows belonging to different products, so one set
 * with a disputed year, or one explicitly-negative row for a DIFFERENT set, collapsed
 * the entire vehicle to AMBIGUOUS and offered nothing. "Set A fits, set B does not" has
 * an obvious right answer — offer A — and it is only reachable by asking about A and B
 * separately.
 */
export function resolveCandidates(
	dataset: FitmentDataset | null,
	selection: VehicleSelection | null,
	options: { kind?: ProductKind; now?: number } = {},
): ProductOutcome[] {
	const refs = candidateProductRefs(dataset, selection, options.kind ?? CONFIGURATOR_PRODUCT_KIND);
	return refs.map((ref) => ({
		ref,
		result: resolveFitment(dataset, selection, {
			saleorProductId: ref.saleorProductId,
			now: options.now,
		}),
	}));
}

export type VehicleOutcome = {
	/** Only these may be offered. Never UNKNOWN, STALE, AMBIGUOUS or a provider outage. */
	verified: ProductOutcome[];
	/**
	 * Sets that fit if the manufacture month turns out to be on the right side of a window edge
	 * (`MAY_FIT_BY_MONTH`), and the source will sell them. SHOWN, never hidden, and never said to
	 * fit: surfaces list them next to `verified` but with the caution, and a month removes the
	 * wrong side. Disjoint from `verified` and `unconfirmed`.
	 */
	monthDependent: ProductOutcome[];
	/** Resolved but not offerable — kept so the UI can explain rather than stay silent. */
	unconfirmed: ProductOutcome[];
	/** Positively ruled out for this exact selection. */
	rejected: ProductOutcome[];
	/** True when the dataset could not answer at all (outage, stale, no vehicle). */
	unanswerable: boolean;
	/** The reason, when unanswerable. */
	unanswerableVerdict: FitmentVerdict | null;
	/** Whether the dataset claims complete coverage of its scope for this make. */
	coverage: FitmentCoverageLevel;
};

/**
 * The page-level answer: what do we know about THIS VEHICLE, across all candidate sets.
 *
 * Deliberately not a single verdict. A page that says "verified" before any set is
 * chosen is claiming something it has not established, and a page that says "this
 * product does not fit" over an empty list is answering a question nobody asked.
 */
export function resolveVehicleOutcome(
	dataset: FitmentDataset | null,
	selection: VehicleSelection | null,
	options: { kind?: ProductKind; now?: number } = {},
): VehicleOutcome {
	const base = resolveFitment(dataset, selection, { now: options.now });
	const empty: VehicleOutcome = {
		verified: [],
		monthDependent: [],
		unconfirmed: [],
		rejected: [],
		unanswerable: true,
		unanswerableVerdict: base.verdict,
		coverage: base.coverage,
	};

	// A missing dataset, a missing vehicle or a stale dataset are conditions of the
	// whole lookup, not properties of any one set.
	if (
		base.verdict === "PROVIDER_UNAVAILABLE" ||
		base.verdict === "NO_VEHICLE_SELECTED" ||
		base.verdict === "STALE"
	) {
		return empty;
	}

	const outcomes = resolveCandidates(dataset, selection, options);
	return {
		// One gate, shared with the cart, the PDP and the listing filter. A set reaches
		// this list only if the verdict is a fit AND the source will stand behind selling
		// this product for it — a `hold` inside an otherwise clean application stops here.
		verified: outcomes.filter((o) =>
			isFitmentOfferable({ verdict: o.result.verdict, eligibility: o.result.product?.eligibility }),
		),
		// Resolved but not offerable: the inconclusive verdicts, plus anything that reads
		// as a fit yet is not sellable. The second half used to be impossible; now a
		// disputed product can match perfectly and still be refused, and the shopper is
		// owed an explanation rather than silence.
		monthDependent: outcomes.filter((o) =>
			isMonthDependentOffer({ verdict: o.result.verdict, eligibility: o.result.product?.eligibility }),
		),
		unconfirmed: outcomes.filter(
			(o) =>
				!isMonthDependentOffer({ verdict: o.result.verdict, eligibility: o.result.product?.eligibility }) &&
				(isInconclusiveVerdict(o.result.verdict) ||
					(o.result.verdict !== "NO_FIT" &&
						!isFitmentOfferable({
							verdict: o.result.verdict,
							eligibility: o.result.product?.eligibility,
						}))),
		),
		rejected: outcomes.filter((o) => o.result.verdict === "NO_FIT"),
		unanswerable: false,
		unanswerableVerdict: null,
		coverage: base.coverage,
	};
}

// Keep the original application objects, including exclusions. A replacement dataset
// gets a fresh index even when its version string is unchanged.
const APPLICATIONS_BY_PRODUCT = new WeakMap<
	FitmentDataset,
	ReadonlyMap<string, readonly FitmentApplication[]>
>();

function productApplications(dataset: FitmentDataset): ReadonlyMap<string, readonly FitmentApplication[]> {
	const existing = APPLICATIONS_BY_PRODUCT.get(dataset);
	if (existing) return existing;

	const index = new Map<string, FitmentApplication[]>();
	for (const application of dataset.applications) {
		// Multiple variants of the same product still represent one application.
		const seen = new Set<string>();
		for (const { saleorProductId } of application.products) {
			if (seen.has(saleorProductId)) continue;
			seen.add(saleorProductId);
			const rows = index.get(saleorProductId);
			if (rows) rows.push(application);
			else index.set(saleorProductId, [application]);
		}
	}
	APPLICATIONS_BY_PRODUCT.set(dataset, index);
	return index;
}

/**
 * Does this dataset speak for this product AT ALL?
 *
 * The gate every surface must pass before it shows a compatibility answer, and it is
 * about the DATASET, never about the product's name, slug, category or Saleor product
 * type. A snow chain, a roof box or a work boot has no row here, and the honest thing to
 * say about it is nothing — the feature stays silent rather than answering a question it
 * was never given data for.
 *
 * Without this gate `coverage.completeForMakeIds` becomes actively dangerous: inside a
 * complete make, `resolveFitment` is entitled to turn an absent row into NO_FIT, which
 * is correct for a roof-rack set in the programme and a flat lie about every product
 * outside it. `FitmentScope` says so in as many words — "complete for Škoda" inside a
 * Nordrive roof-rack programme does not license the sentence "nothing fits your Škoda".
 *
 * Negative rows count. A product the source explicitly rules out for some vehicle is
 * still a product the source knows about, and hiding the box would drop the one warning
 * that matters most.
 */
export function datasetSpeaksForProduct(dataset: FitmentDataset | null, saleorProductId: string): boolean {
	if (!dataset) return false;
	return productApplications(dataset).has(saleorProductId);
}

/**
 * The vehicles a given product is documented to fit — the PDP's "which cars is this
 * for?" question, which is asked with NO vehicle selected and must be answerable then.
 */
export function collectApplicationsForProduct(
	dataset: FitmentDataset | null,
	saleorProductId: string,
): FitmentApplication[] {
	if (!dataset) return [];
	return (
		productApplications(dataset)
			.get(saleorProductId)
			?.filter((a) => !a.negative) ?? []
	);
}

/** Every row that names a product, the ones that say it does not fit included. */
export const documentedRowsForProduct = (
	dataset: FitmentDataset,
	saleorProductId: string,
): readonly FitmentApplication[] => productApplications(dataset).get(saleorProductId) ?? [];
