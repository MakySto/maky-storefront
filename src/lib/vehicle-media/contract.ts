import { createHash } from "node:crypto";

/**
 * The list of vehicle pictures CFM approves for the shop: make logos, model illustrations and photos of one
 * generation, with the author and licence of each free one.
 *
 * Contract: `backend/docs/contracts/VEHICLE_MEDIA_V1.md` in CarFitManager-4, with its JSON Schema and the
 * example kept here as a fixture. This is the consumer half of it and is pure (bytes in, a verdict out).
 * `catalog-release/sync.ts` takes the list, `released.ts` answers a page and `files.ts` hands out the files.
 *
 * What the shop may rely on:
 *
 *   - A PICTURE IS OPTIONAL. Every function here answers "no picture" rather than throwing at a render, and a
 *     page without one is the page the shop has today: the same list, names, years and links.
 *   - A PICTURE BELONGS TO ONE VEHICLE ID. It is found by the exact `vehicleId` and the matching kind, never by
 *     name, slug or a similar generation. Two pictures that claim one place are both left out.
 *   - ONE BAD ENTRY COSTS ONE PICTURE. Only a file that is not the approved delivery is refused as a whole.
 *   - A WITHDRAWN PICTURE STAYS WITHDRAWN. `revoked` outranks `items`, and `takeVehicleMedia` carries what this
 *     process has seen withdrawn into every later list, so an older release cannot bring it back.
 */

export const VEHICLE_MEDIA_SCHEMA = "maky.vehicle-media/1";

/** Every make, model and generation of today (2 561) at ~2 KB an entry is ~5 MB. More than this is not the list. */
export const VEHICLE_MEDIA_MAX_BYTES = 8 * 1_048_576;

export type VehicleKind = "make" | "model" | "generation";
export type VehicleMediaKind = "make_logo" | "model_illustration" | "generation_photo";

/**
 * What each kind may show. A generation photo on a model would claim a car the shopper did not pick. A list of models
 * may borrow the newest generation's (`newestPicture`), because it names the whole model and asks for the car.
 */
const VEHICLE_KIND_OF: Readonly<Record<VehicleMediaKind, VehicleKind>> = {
	make_logo: "make",
	model_illustration: "model",
	generation_photo: "generation",
};

const ID_PREFIX_OF: Readonly<Record<VehicleKind, string>> = {
	make: "veh:mk:",
	model: "veh:md:",
	generation: "veh:gn:",
};

/** The manifest's entry for the list (section `vehicleMedia`, manifest 1.2.0). */
export type VehicleMediaEntry = {
	readonly release: number;
	readonly id: string;
	readonly file: string;
	readonly sha256: string;
	readonly bytes: number;
	/** Where this server reads a variant from (`variantBase + file`). Never an address a browser is given. */
	readonly variantBase: string;
};

export type VehicleMediaVariant = {
	readonly file: string;
	readonly sha256: string;
	readonly bytes: number;
	readonly width: number;
	readonly height: number;
	readonly format: "avif" | "webp";
};

export type VehicleMediaCredit = {
	readonly author: string;
	readonly title: string;
	/** Where the original was published. For the credit line only: the shop never loads a picture from it. */
	readonly sourceUrl: string;
	readonly license: { readonly name: string; readonly url: string };
	/** The original was cropped or otherwise altered, which most licences ask to be said. */
	readonly modified: boolean;
};

export type VehicleMediaItem = {
	readonly mediaId: string;
	readonly kind: VehicleMediaKind;
	readonly vehicleId: string;
	/** The markets the rights cover, spelled out. An empty list is a fault, never "everywhere". */
	readonly markets: readonly string[];
	readonly validFrom: number;
	/** Exclusive. `null` = the rights carry no end. */
	readonly validTo: number | null;
	/** By language. A language it does not state is served as decorative, never with another language's text. */
	readonly alt: Readonly<Record<string, string>>;
	readonly variants: readonly VehicleMediaVariant[];
	/** `null` for the shop's own and bought photos, which name nobody. */
	readonly credit: VehicleMediaCredit | null;
	/** An AI edited the photo, if only its background. */
	readonly aiEdited: boolean;
};

/** `markets: null` = withdrawn everywhere. */
export type VehicleMediaRevocation = {
	readonly mediaId: string;
	readonly markets: readonly string[] | null;
};

export type VehicleMediaFault = { readonly mediaId: string | null; readonly reason: string };

export type VehicleMediaList = {
	readonly entry: VehicleMediaEntry;
	/** `vehicleId` → its pictures. */
	readonly byVehicleId: ReadonlyMap<string, readonly VehicleMediaItem[]>;
	readonly revoked: readonly VehicleMediaRevocation[];
	/** The entries that were left out, and why, for the status document. */
	readonly faults: readonly VehicleMediaFault[];
};

export type VehicleMediaParse =
	| { readonly ok: true; readonly list: VehicleMediaList }
	| { readonly ok: false; readonly reason: string };

const SHA256_RE = /^[0-9a-f]{64}$/;
const MEDIA_ID_RE = /^vm:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MARKET_RE = /^[a-z]{2}$/;
/** One path segment that names its own type; SVG is not among them, because it can carry script. */
const VARIANT_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.(avif|webp)$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

class Fault extends Error {}

function fail(reason: string): never {
	throw new Fault(reason);
}

function record(value: unknown, what: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) fail(`${what} is not an object`);
	return value as Record<string, unknown>;
}

function list(value: unknown, what: string): readonly unknown[] {
	if (!Array.isArray(value)) fail(`${what} is not a list`);
	return value;
}

function text(value: unknown, what: string): string {
	if (typeof value !== "string" || value.trim() === "") fail(`${what} is not a text`);
	return value;
}

function positive(value: unknown, what: string): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
		fail(`${what} is not a positive integer`);
	return value;
}

function matching(value: unknown, pattern: RegExp, what: string): string {
	if (typeof value !== "string" || !pattern.test(value)) fail(`${what} is malformed`);
	return value;
}

function instant(value: unknown, what: string): number {
	const at = Date.parse(matching(value, INSTANT_RE, what));
	if (Number.isNaN(at)) fail(`${what} is not a date`);
	return at;
}

function httpsUrl(value: unknown, what: string): string {
	const raw = text(value, what);
	if (!URL.canParse(raw) || new URL(raw).protocol !== "https:") fail(`${what} is not an https address`);
	return raw;
}

function markets(value: unknown, what: string): readonly string[] {
	const codes = list(value, what).map((code) => matching(code, MARKET_RE, what));
	if (codes.length === 0) fail(`${what} is empty`);
	return codes;
}

function variant(value: unknown): VehicleMediaVariant {
	const raw = record(value, "a variant");
	const file = matching(raw.file, VARIANT_FILE_RE, "variant.file");
	if (raw.format !== "avif" && raw.format !== "webp") fail("variant.format is not avif or webp");
	if (!file.endsWith(`.${raw.format}`)) fail("variant.file and variant.format disagree");
	return {
		file,
		sha256: matching(raw.sha256, SHA256_RE, "variant.sha256"),
		bytes: positive(raw.bytes, "variant.bytes"),
		width: positive(raw.width, "variant.width"),
		height: positive(raw.height, "variant.height"),
		format: raw.format,
	};
}

function credit(value: unknown): VehicleMediaCredit | null {
	// Absent is a mistake; `null` is CFM saying that nothing has to be credited.
	if (value === null) return null;
	const raw = record(value, "credit");
	const license = record(raw.license, "credit.license");
	if (typeof raw.modified !== "boolean") fail("credit.modified is not stated");
	return {
		author: text(raw.author, "credit.author"),
		title: text(raw.title, "credit.title"),
		sourceUrl: httpsUrl(raw.sourceUrl, "credit.sourceUrl"),
		license: {
			name: text(license.name, "credit.license.name"),
			url: httpsUrl(license.url, "credit.license.url"),
		},
		modified: raw.modified,
	};
}

function item(raw: Record<string, unknown>): VehicleMediaItem {
	const kind = raw.kind as VehicleMediaKind;
	if (typeof raw.kind !== "string" || !Object.hasOwn(VEHICLE_KIND_OF, raw.kind)) fail("kind is unknown");
	const vehicleId = text(raw.vehicleId, "vehicleId");
	if (!vehicleId.startsWith(ID_PREFIX_OF[VEHICLE_KIND_OF[kind]]))
		fail(`${kind} cannot belong to ${vehicleId}`);
	const validFrom = instant(raw.validFrom, "validFrom");
	const validTo = raw.validTo === null ? null : instant(raw.validTo, "validTo");
	if (validTo !== null && validTo <= validFrom) fail("validTo is not after validFrom");
	const variants = list(raw.variants, "variants").map(variant);
	if (variants.length === 0) fail("variants is empty");
	if (typeof raw.aiEdited !== "boolean") fail("aiEdited is not stated");
	return {
		mediaId: matching(raw.mediaId, MEDIA_ID_RE, "mediaId"),
		kind,
		vehicleId,
		markets: markets(raw.markets, "markets"),
		validFrom,
		validTo,
		alt: Object.fromEntries(
			Object.entries(record(raw.alt, "alt")).map(([language, words]) => [language, text(words, "alt")]),
		),
		variants,
		credit: credit(raw.credit),
		aiEdited: raw.aiEdited,
	};
}

/** One withdrawal, as the list writes it. Exported because the restart cache keeps the ones seen in the same shape. */
export function parseVehicleMediaRevocation(value: unknown): VehicleMediaRevocation {
	const raw = record(value, "a revocation");
	return {
		mediaId: matching(raw.mediaId, MEDIA_ID_RE, "revoked.mediaId"),
		markets: raw.markets === null ? null : markets(raw.markets, "revoked.markets"),
	};
}

/** Entries that claim a place another entry also claims. Which one is right is CFM's to say, not a guess. */
function collisions(items: readonly VehicleMediaItem[]): ReadonlySet<VehicleMediaItem> {
	const claims = new Map<string, VehicleMediaItem[]>();
	for (const entry of items) {
		const keys = [
			`id|${entry.mediaId}`,
			...new Set(entry.markets.map((market) => `${entry.vehicleId}|${entry.kind}|${market}`)),
		];
		for (const key of keys) claims.set(key, [...(claims.get(key) ?? []), entry]);
	}
	return new Set([...claims.values()].filter((claimed) => claimed.length > 1).flat());
}

/**
 * The bytes the manifest's entry names → the list, or why the file is not the approved delivery.
 *
 * An unreadable revocation refuses the file: skipping it would show a picture somebody withdrew.
 */
export function parseVehicleMedia(bytes: Uint8Array, entry: VehicleMediaEntry): VehicleMediaParse {
	if (entry.bytes > VEHICLE_MEDIA_MAX_BYTES) return { ok: false, reason: "the list is too large" };
	if (bytes.byteLength !== entry.bytes) return { ok: false, reason: "size differs from the manifest" };
	if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256)
		return { ok: false, reason: "sha256 differs from the manifest" };

	const items: VehicleMediaItem[] = [];
	const faults: VehicleMediaFault[] = [];
	let revoked: readonly VehicleMediaRevocation[];
	try {
		const document = record(JSON.parse(new TextDecoder().decode(bytes)), "the list");
		if (document.schema !== VEHICLE_MEDIA_SCHEMA) fail(`schema is not ${VEHICLE_MEDIA_SCHEMA}`);
		if (document.id !== entry.id) fail("id differs from the manifest");
		revoked = list(document.revoked, "revoked").map(parseVehicleMediaRevocation);
		for (const value of list(document.items, "items")) {
			const mediaId = (value as { mediaId?: unknown } | null)?.mediaId;
			try {
				items.push(item(record(value, "an item")));
			} catch (error) {
				if (!(error instanceof Fault)) throw error;
				faults.push({ mediaId: typeof mediaId === "string" ? mediaId : null, reason: error.message });
			}
		}
	} catch (error) {
		if (error instanceof Fault) return { ok: false, reason: error.message };
		if (error instanceof SyntaxError) return { ok: false, reason: "the list is not JSON" };
		throw error;
	}

	const ambiguous = collisions(items);
	const byVehicleId = new Map<string, VehicleMediaItem[]>();
	for (const picture of items) {
		if (ambiguous.has(picture)) {
			faults.push({ mediaId: picture.mediaId, reason: "another entry claims the same id or place" });
			continue;
		}
		byVehicleId.set(picture.vehicleId, [...(byVehicleId.get(picture.vehicleId) ?? []), picture]);
	}
	return { ok: true, list: { entry, byVehicleId, revoked, faults } };
}

/** Why the list `incoming` names may not replace the held one, or `null`. Needs no download to answer. */
export function vehicleMediaRefusal(
	held: VehicleMediaEntry | null,
	incoming: VehicleMediaEntry,
): string | null {
	if (!held) return null;
	if (incoming.release < held.release) return `release ${incoming.release} is older than ${held.release}`;
	if (incoming.release === held.release && incoming.sha256 !== held.sha256)
		return `two lists claim release ${held.release}`;
	return null;
}

/** The list with every withdrawal this process has seen, whether or not the list names it. */
export function withRevocations(
	media: VehicleMediaList,
	seen: readonly VehicleMediaRevocation[],
): VehicleMediaList {
	const named = new Set(media.revoked.map((entry) => JSON.stringify(entry)));
	const carried = seen.filter((entry) => !named.has(JSON.stringify(entry)));
	return carried.length === 0 ? media : { ...media, revoked: [...media.revoked, ...carried] };
}

/**
 * The list to serve once `incoming` has verified, or why the held one stays.
 *
 * A lower release is refused, as for every other part of the manifest. Withdrawals this process has already
 * seen are kept whatever the incoming list says: rights that ended do not come back with an old file, and a
 * picture that may be shown again is approved in CFM as a new one with a new `mediaId`.
 */
export function takeVehicleMedia(
	held: VehicleMediaList | null,
	incoming: VehicleMediaList,
): { readonly list: VehicleMediaList; readonly refused: string | null } {
	if (!held) return { list: incoming, refused: null };
	const refused = vehicleMediaRefusal(held.entry, incoming.entry);
	return refused ? { list: held, refused } : { list: withRevocations(incoming, held.revoked), refused: null };
}

export type VehicleMediaView = {
	readonly mediaId: string;
	/** Narrowest first. */
	readonly variants: readonly VehicleMediaVariant[];
	/** Empty = decorative: the name and the years are always beside it as text. */
	readonly alt: string;
	/** Unless `null`, named on the market's page of authors, which the page with the picture links to. */
	readonly credit: VehicleMediaCredit | null;
};

/** Whether the rights to `picture` cover this market at this instant: named, inside its dates, not withdrawn. */
function mayShow(media: VehicleMediaList, picture: VehicleMediaItem, market: string, now: number): boolean {
	if (!picture.markets.includes(market)) return false;
	if (now < picture.validFrom || (picture.validTo !== null && now >= picture.validTo)) return false;
	return !media.revoked.some(
		(entry) =>
			entry.mediaId === picture.mediaId && (entry.markets === null || entry.markets.includes(market)),
	);
}

/**
 * The picture a page of `market` may show for this vehicle at `now`, or `null` for the text the shop has today.
 *
 * `kind` is the kind of the node the page renders, so an id that means something else there shows nothing.
 * `now` is passed in: a render under Cache Components must not read the clock itself.
 */
export function vehicleMediaFor(
	media: VehicleMediaList | null,
	where: {
		readonly vehicleId: string;
		readonly kind: VehicleKind;
		readonly market: string;
		readonly language: string;
		readonly now: number;
	},
): VehicleMediaView | null {
	if (!media) return null;
	const found = media.byVehicleId
		.get(where.vehicleId)
		?.find(
			(entry) => VEHICLE_KIND_OF[entry.kind] === where.kind && mayShow(media, entry, where.market, where.now),
		);
	if (!found) return null;
	return {
		mediaId: found.mediaId,
		variants: [...found.variants].sort((a, b) => a.width - b.width),
		alt: found.alt[where.language] ?? "",
		credit: found.credit,
	};
}

export type VehicleMediaCredited = Pick<VehicleMediaItem, "mediaId" | "vehicleId" | "aiEdited"> & {
	readonly credit: VehicleMediaCredit;
};

/** Every picture `market` may show at `now` whose author has to be named: the list on the page of authors. */
export function vehicleMediaCredits(
	media: VehicleMediaList | null,
	{ market, now }: { readonly market: string; readonly now: number },
): readonly VehicleMediaCredited[] {
	if (!media) return [];
	return [...media.byVehicleId.values()].flat().flatMap((picture) => {
		const { mediaId, vehicleId, aiEdited, credit: owed } = picture;
		return owed && mayShow(media, picture, market, now)
			? [{ mediaId, vehicleId, aiEdited, credit: owed }]
			: [];
	});
}

/**
 * The variant a request for `file` in `market` may have at `now`, or `null`.
 *
 * Asked for every request, by the same rule the page is rendered by: a page saved before a withdrawal still
 * names the file, and this is where it stops being answered.
 */
export function vehicleMediaVariantFor(
	media: VehicleMediaList | null,
	where: { readonly file: string; readonly market: string; readonly now: number },
): VehicleMediaVariant | null {
	if (!media) return null;
	for (const pictures of media.byVehicleId.values()) {
		for (const picture of pictures) {
			const variant = picture.variants.find((entry) => entry.file === where.file);
			// One file can belong to two approvals (a market withdrawn from the first, say): any that holds is enough.
			if (variant && mayShow(media, picture, where.market, where.now)) return variant;
		}
	}
	return null;
}
