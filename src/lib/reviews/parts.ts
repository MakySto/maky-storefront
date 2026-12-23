import { createHash } from "node:crypto";

/**
 * The identity of the bars inside a set, by the rules of the contract (`vectors/part-keys.json`, shared with the
 * CMS). CFM documents what a set is made of on the variant (`maky_composition`), version by version. Two sets
 * share the ratings of their bars only when the whole documented pair is the same: maker, model, revision,
 * length, role and number of pieces. Anything less than a whole pair has no key. A name, an EAN, a car or a price says nothing about that, and a document
 * that cannot be trusted in full, or two versions that claim the same moment, gives no key at all.
 */

const BAR_ROLES: ReadonlySet<string> = new Set(["bars", "bars-front", "bars-rear"]);
/** Every role we understand. A set with any other part may be a set we do not understand. */
const ROLES: ReadonlySet<string> = new Set([
	...BAR_ROLES,
	"feet",
	"kit",
	"lock",
	"endcap",
	"tool",
	"accessory",
]);
const NAME = /^[^|\u0000-\u001f\u007f]{1,80}$/;

type Raw = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Raw =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null =>
	typeof value === "string" && NAME.test(value.trim()) ? value.trim().normalize("NFC") : null;

const whole = (value: unknown, max: number): number | null =>
	typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max ? value : null;

const instant = (value: unknown): number | null =>
	typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value))
		? Date.parse(value)
		: null;

interface Component {
	readonly role: string;
	/** `role|maker|id|revision|length`, `null` for a bar without a documented length. */
	readonly identity: string | null;
	readonly label: string;
	readonly quantity: number;
}

interface Version {
	readonly from: number;
	/** `null` while the version is the current one. */
	readonly to: number | null;
	readonly components: readonly Component[];
	/** How many bars the maker packs, documented only where it is not the usual pair. */
	readonly barsPerSet: number | null;
}

function componentOf(raw: unknown): Component | null {
	if (!isRecord(raw)) return null;
	const [id, maker, role] = [text(raw.id), text(raw.maker), text(raw.role)];
	const revision = text(typeof raw.revision === "number" ? String(raw.revision) : raw.revision);
	const quantity = whole(raw.quantity, 99);
	if (!id || !maker || !role || !revision || !quantity) return null;
	const length = whole(raw.lengthMm, 10_000);
	return {
		role,
		identity: length === null ? null : [role, maker, id, revision, length].join("|"),
		label: text(raw.label) ?? `${maker} ${id}`,
		quantity,
	};
}

function versionOf(raw: unknown): Version | null {
	if (!isRecord(raw) || !text(raw.source) || !Array.isArray(raw.components) || !raw.components.length)
		return null;
	const [from, to] = [instant(raw.validFrom), raw.validTo === null ? null : instant(raw.validTo)];
	const components = raw.components.map(componentOf);
	if (from === null || (raw.validTo !== null && to === null) || components.includes(null)) return null;
	const barsPerSet = whole(raw.barsPerSet, 8);
	if (raw.barsPerSet != null && barsPerSet === null) return null;
	return { from, to, components: components as Component[], barsPerSet };
}

function versionsOf(document: string | null | undefined): readonly Version[] {
	try {
		const parsed: unknown = JSON.parse(document ?? "");
		if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.versions)) return [];
		const versions = parsed.versions.map(versionOf);
		return versions.includes(null) ? [] : (versions as Version[]);
	} catch {
		return [];
	}
}

export interface Bars {
	/** What a rating of these bars belongs to: `part:<key>`. */
	readonly subject: string;
	readonly label: string;
}

const validAt = (document: string | null | undefined, at: number): Version | null => {
	const valid = versionsOf(document).filter(({ from, to }) => from <= at && (to === null || at < to));
	return valid.length === 1 ? valid[0] : null;
};

/**
 * The bars of one whole set: two pieces of the same bar, or one documented front and one documented rear. One
 * bar, two fronts, two different bars nobody assigned to a place and a set with a part of an unknown role are not.
 * Where CFM documents how many the maker packs, exactly that many have to be there instead.
 */
function isWholeSet({ components, barsPerSet }: Version): boolean {
	if (!components.every(({ role }) => ROLES.has(role))) return false;
	const of = (wanted: string) => components.filter(({ role }) => role === wanted);
	const pieces = (wanted: string) => of(wanted).reduce((sum, { quantity }) => sum + quantity, 0);
	const [plain, front, rear] = [pieces("bars"), pieces("bars-front"), pieces("bars-rear")];
	if (barsPerSet !== null) return plain + front + rear === barsPerSet;
	return plain
		? plain === 2 && !front && !rear && new Set(of("bars").map(({ identity }) => identity)).size === 1
		: front === 1 && rear === 1;
}

/** The key of the documented bars of a set at one moment, by the contract; `null` when there is none. */
export function barsAt(document: string | null | undefined, at: number): Bars | null {
	const version = validAt(document, at);
	if (!version || !isWholeSet(version)) return null;
	const bars = version.components.filter(({ role }) => BAR_ROLES.has(role));
	if (!bars.length) return null;
	const pieces = new Map<string, number>();
	for (const { identity, quantity } of bars) {
		if (identity === null) return null;
		pieces.set(identity, (pieces.get(identity) ?? 0) + quantity);
	}
	const canonical = [...pieces]
		.map(([identity, quantity]) => `${identity}|${quantity}`)
		.sort()
		.join("\n");
	const key = createHash("sha256").update(`maky-part/1\n${canonical}`, "utf8").digest("hex").slice(0, 32);
	return {
		subject: `part:${key}`,
		label: [...new Set(bars.map(({ label }) => label))].join(" + ").slice(0, 160),
	};
}
