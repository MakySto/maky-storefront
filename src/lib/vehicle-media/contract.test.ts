import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import olderExample from "@/lib/catalog-release/fixtures/manifest-1.1.0.example.json";
import manifestExample from "@/lib/catalog-release/fixtures/manifest-1.2.0.example.json";
import { manifestSelfSha256, parseManifest } from "@/lib/catalog-release/manifest";

import {
	type VehicleKind,
	type VehicleMediaEntry,
	type VehicleMediaList,
	parseVehicleMedia,
	takeVehicleMedia,
	vehicleMediaCredits,
	vehicleMediaFor,
	vehicleMediaVariantFor,
} from "./contract";

/**
 * The approved vehicle pictures, on one make and two generations of the Audi A6 Avant: C8 has an approved
 * picture, FN had one that was withdrawn.
 *
 * `fixtures/vehicle-media.example.json` is byte for byte the example CFM keeps beside its contract
 * (`backend/docs/contracts/examples/maky-vehicle-media-1.example.json`); CFM's test pins the same SHA-256.
 * The vehicle ids are the public ones of the fitment dataset; the picture, its author and its rights are made up.
 */

const EXAMPLE = readFileSync(join(__dirname, "fixtures", "vehicle-media.example.json"));
const EXAMPLE_SHA256 = "dd6bf89733e4d47a63d15b6ffa7d653d2d98e6048b9636de5f6b92d7eb5e06cc";

const MAKE = "veh:mk:8f572ed9-e52a-4ca5-8a8d-f5c99c9ad32c";
const MODEL = "veh:md:d7f5602c-c7b2-4ba5-80c0-b3a02222ebb1";
const C8 = "veh:gn:f91e77b4-ad94-49dd-9a68-05b2b3c2345c";
const FN = "veh:gn:e0671646-89b7-4d96-a18d-2a47afbf3eef";
const C8_MEDIA = "vm:5f0c1d9e-6a3b-4c57-9d21-0b7e4a1f8c80";
const FN_MEDIA = "vm:c2a7f3b4-18de-4e60-8f95-7d3c6b2a9ef1";

const NOW = Date.parse("2026-12-21T21:30:00Z");

type Doc = Record<string, any>;

function entryFor(bytes: Uint8Array, id: string, release = 2): VehicleMediaEntry {
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	return {
		release,
		id,
		file: `maky_vehicle_media_1-${sha256.slice(0, 16)}.json`,
		sha256,
		bytes: bytes.byteLength,
		variantBase: "https://cfm.example/vehicle-media/",
	};
}

/** The example with one thing changed, delivered correctly, so the change is the only fault. */
function parsed(change: (doc: Doc) => void = () => undefined, release = 2) {
	const doc = JSON.parse(EXAMPLE.toString("utf8")) as Doc;
	change(doc);
	const bytes = new TextEncoder().encode(JSON.stringify(doc));
	return parseVehicleMedia(bytes, entryFor(bytes, doc.id, release));
}

function listOf(change?: (doc: Doc) => void, release?: number): VehicleMediaList {
	const result = parsed(change, release);
	if (!result.ok) throw new Error(result.reason);
	return result.list;
}

function show(
	media: VehicleMediaList | null,
	vehicleId: string,
	{ kind = "generation" as VehicleKind, market = "sk", language = "sk", now = NOW } = {},
) {
	return vehicleMediaFor(media, { vehicleId, kind, market, language, now });
}

describe("the example CFM keeps beside its contract", () => {
	const result = parseVehicleMedia(EXAMPLE, entryFor(EXAMPLE, "vehicle-media-example.2"));
	const media = result.ok ? result.list : null;

	it("is the file CFM pins, and reads without a fault", () => {
		expect(createHash("sha256").update(EXAMPLE).digest("hex")).toBe(EXAMPLE_SHA256);
		expect(media?.faults).toEqual([]);
	});

	it("gives C8 its picture, narrowest variant first, with the credit the licence asks for", () => {
		const view = show(media, C8);
		expect(view?.mediaId).toBe(C8_MEDIA);
		expect([...new Set(view?.variants.map((variant) => variant.width))]).toEqual([320, 640, 960]);
		expect(view?.credit).toMatchObject({ license: { name: "CC BY-SA 4.0" }, modified: true });
	});

	it("gives FN, the model and the make nothing, so they stay text", () => {
		expect(show(media, FN)).toBeNull();
		expect(show(media, MODEL, { kind: "model" })).toBeNull();
		expect(show(media, MAKE, { kind: "make" })).toBeNull();
	});

	it("has no picture for anyone while there is no list", () => {
		expect(show(null, C8)).toBeNull();
	});

	it("serves a language without a description as decorative, not with another language's words", () => {
		expect(show(media, C8, { market: "de", language: "de" })?.alt).toContain("Musterbild");
		expect(show(media, C8, { market: "fr", language: "fr" })?.alt).toBe("");
	});
});

describe("a picture that does not belong there", () => {
	it("is not shown on a node of another kind", () => {
		expect(show(listOf(), C8, { kind: "model" })).toBeNull();
	});

	it("is refused when a generation photo is tied to a model", () => {
		const media = listOf((doc) => (doc.items[0].vehicleId = MODEL));
		expect(show(media, MODEL, { kind: "model" })).toBeNull();
		expect(media.faults).toEqual([
			{ mediaId: C8_MEDIA, reason: `generation_photo cannot belong to ${MODEL}` },
		]);
	});

	it("is left out together with the other one when two claim the same generation and market", () => {
		const media = listOf((doc) => {
			const second = structuredClone(doc.items[0]);
			second.mediaId = "vm:00000000-0000-4000-8000-000000000001";
			second.markets = ["sk"];
			doc.items.push(second);
		});
		expect(show(media, C8)).toBeNull();
		expect(media.faults).toHaveLength(2);
	});

	it("is left out when one media id is used for two generations", () => {
		const media = listOf((doc) => doc.items.push({ ...structuredClone(doc.items[0]), vehicleId: FN }));
		expect(show(media, C8)).toBeNull();
		expect(show(media, FN)).toBeNull();
	});
});

describe("rights", () => {
	it("taken away in Germany alone leave the other markets their picture", () => {
		const media = listOf((doc) => {
			doc.items[0].markets = doc.items[0].markets.filter((market: string) => market !== "de");
		});
		expect(show(media, C8, { market: "de", language: "de" })).toBeNull();
		expect(show(media, C8, { market: "at", language: "de" })).not.toBeNull();
	});

	it("start and end at the stated instants", () => {
		const at = (value: string) => show(listOf(), C8, { now: Date.parse(value) });
		expect(at("2026-11-30T23:59:59Z")).toBeNull();
		expect(at("2026-12-01T00:00:00Z")).not.toBeNull();
		expect(at("2027-11-30T23:59:59Z")).not.toBeNull();
		expect(at("2027-12-01T00:00:00Z")).toBeNull();
	});

	it("withdrawn outrank an item that is still in the list, everywhere or in the markets named", () => {
		const everywhere = listOf((doc) => doc.revoked.push({ mediaId: C8_MEDIA, markets: null }));
		expect(show(everywhere, C8)).toBeNull();
		const germany = listOf((doc) => doc.revoked.push({ mediaId: C8_MEDIA, markets: ["de"] }));
		expect(show(germany, C8, { market: "de", language: "de" })).toBeNull();
		expect(show(germany, C8)).not.toBeNull();
	});
});

describe("a later or an earlier list", () => {
	/** Release 1, as it was before FN's picture was withdrawn. */
	const withFn = (doc: Doc) => {
		doc.revoked = [];
		doc.items.push({ ...structuredClone(doc.items[0]), mediaId: FN_MEDIA, vehicleId: FN });
	};

	it("takes FN's picture away and leaves C8's", () => {
		const first = takeVehicleMedia(null, listOf(withFn, 1)).list;
		expect(show(first, FN)).not.toBeNull();
		const second = takeVehicleMedia(first, listOf(undefined, 2)).list;
		expect(show(second, FN)).toBeNull();
		expect(show(second, C8)).not.toBeNull();
	});

	it("does not bring a withdrawn picture back: not as the old release, not as the old list under a new number", () => {
		const held = listOf(undefined, 2);
		const older = takeVehicleMedia(held, listOf(withFn, 1));
		expect(older.refused).toContain("older");
		expect(show(older.list, FN)).toBeNull();
		const renumbered = takeVehicleMedia(held, listOf(withFn, 3));
		expect(renumbered.refused).toBeNull();
		expect(show(renumbered.list, FN)).toBeNull();
		expect(show(renumbered.list, C8)).not.toBeNull();
	});

	it("is refused when it claims the held release with other bytes", () => {
		expect(takeVehicleMedia(listOf(undefined, 2), listOf(withFn, 2)).refused).toContain("two lists");
	});
});

describe("a list that is not the approved delivery", () => {
	it("is refused for a wrong size or checksum", () => {
		const entry = entryFor(EXAMPLE, "vehicle-media-example.2");
		expect(parseVehicleMedia(EXAMPLE.subarray(1), entry)).toEqual({
			ok: false,
			reason: "size differs from the manifest",
		});
		const swapped = Uint8Array.from(EXAMPLE);
		swapped[swapped.length - 1] = 32;
		expect(parseVehicleMedia(swapped, entry)).toEqual({
			ok: false,
			reason: "sha256 differs from the manifest",
		});
	});

	it.each<[string, (doc: Doc) => void]>([
		["another schema", (doc) => (doc.schema = "maky.vehicle-media/2")],
		["no revocations stated", (doc) => delete doc.revoked],
		["a revocation nobody can read", (doc) => (doc.revoked[0].mediaId = "vm:?")],
		["a revocation for no market", (doc) => (doc.revoked[0].markets = [])],
	])("is refused for %s", (_what, change) => {
		expect(parsed(change).ok).toBe(false);
	});
});

describe("one bad entry", () => {
	it.each<[string, (item: Doc) => void]>([
		["an SVG", (item) => (item.variants[0].file = "logo.svg")],
		["a path", (item) => (item.variants[0].file = "../a.webp")],
		["no variant", (item) => (item.variants = [])],
		["no markets", (item) => (item.markets = [])],
		["a credit nobody decided about", (item) => delete item.credit],
		["nothing said about AI", (item) => delete item.aiEdited],
		["a source that is not https", (item) => (item.credit.sourceUrl = "javascript:alert(1)")],
		["rights that end before they start", (item) => (item.validTo = "2026-01-01T00:00:00Z")],
		["an impossible date", (item) => (item.validFrom = "2026-13-01T00:00:00Z")],
		["an unknown kind", (item) => (item.kind = "roof_type")],
	])("with %s costs that picture and no other", (_what, change) => {
		const media = listOf((doc) => {
			const other = structuredClone(doc.items[0]);
			other.mediaId = "vm:00000000-0000-4000-8000-000000000002";
			other.vehicleId = FN;
			doc.items.push(other);
			change(doc.items[0]);
		});
		expect(show(media, C8)).toBeNull();
		expect(show(media, FN)).not.toBeNull();
		expect(media.faults).toHaveLength(1);
	});
});

describe("the authors a market has to name", () => {
	const named = (media: VehicleMediaList | null, market = "sk", now = NOW) =>
		vehicleMediaCredits(media, { market, now }).map(({ vehicleId, credit }) => [vehicleId, credit.author]);

	it("are those of the free photos it may show now, and of no others", () => {
		expect(named(listOf())).toEqual([[C8, "Example Author"]]);
		expect(named(null)).toEqual([]);
		expect(named(listOf((doc) => (doc.items[0].credit = null)))).toEqual([]);
		expect(named(listOf(), "sk", Date.parse("2027-12-01T00:00:00Z"))).toEqual([]);
		const withdrawn = listOf((doc) => doc.revoked.push({ mediaId: C8_MEDIA, markets: ["de"] }));
		expect(named(withdrawn, "de")).toEqual([]);
		expect(named(withdrawn)).toHaveLength(1);
	});
});

describe("the file a request asks for", () => {
	const FILE = "maky_vehicle_media-a5da701589eadce9.avif";
	const ask = (media: VehicleMediaList | null, { file = FILE, market = "sk", now = NOW } = {}) =>
		vehicleMediaVariantFor(media, { file, market, now })?.file ?? null;

	it("is answered by the rule the page is rendered by", () => {
		expect(ask(listOf())).toBe(FILE);
		expect(ask(listOf((doc) => (doc.items[0].markets = ["de"])))).toBeNull();
		expect(ask(listOf(), { file: "maky_vehicle_media-0000000000000000.avif" })).toBeNull();
		expect(ask(listOf((doc) => (doc.items[0].validTo = "2026-12-21T21:30:00Z")))).toBeNull();
		expect(ask(listOf((doc) => doc.revoked.push({ mediaId: C8_MEDIA, markets: ["de"] })))).toBe(FILE);
		expect(
			ask(
				listOf((doc) => doc.revoked.push({ mediaId: C8_MEDIA, markets: ["de"] })),
				{ market: "de" },
			),
		).toBeNull();
		expect(ask(null)).toBeNull();
	});
});

describe("the manifest that names the list", () => {
	const POINTER = "https://cfm.example/media/fitment/releases/MANIFEST.json";

	function read(change: (doc: Doc) => void = () => undefined, example: Doc = manifestExample) {
		const doc = structuredClone(example);
		change(doc);
		doc.selfSha256 = manifestSelfSha256(doc);
		const result = parseManifest(new TextEncoder().encode(JSON.stringify(doc, null, 1)), POINTER);
		if (!result.ok) throw new Error(result.fault.message);
		const { selfSha256: _own, vehicleMedia, vehicleMediaFault, ...rest } = result.manifest;
		return { vehicleMedia, vehicleMediaFault, rest };
	}

	it("is CFM's example, sealed as CFM seals it, and names the example list", () => {
		expect(manifestSelfSha256(manifestExample as Doc)).toBe(manifestExample.selfSha256);
		const { vehicleMedia, vehicleMediaFault } = read();
		expect(vehicleMediaFault).toBeNull();
		expect(vehicleMedia).toMatchObject({ release: 2, variantBase: "https://cfm.example/vehicle-media/" });
		expect(vehicleMedia && parseVehicleMedia(EXAMPLE, vehicleMedia).ok).toBe(true);
	});

	it("says nothing about pictures in the older export, or before the first release of a list", () => {
		for (const { vehicleMedia, vehicleMediaFault } of [
			read(undefined, olderExample),
			read((doc) => (doc.vehicleMedia = null)),
		])
			expect([vehicleMedia, vehicleMediaFault]).toEqual([null, null]);
	});

	it.each<[string, (doc: Doc) => void]>([
		["nonsense", (doc) => (doc.vehicleMedia = "?")],
		["another major version", (doc) => (doc.vehicleMedia.contract.schema = "maky.vehicle-media/2")],
		["a path for a name", (doc) => (doc.vehicleMedia.file = "../list.json")],
		["a list too large to be one", (doc) => (doc.vehicleMedia.bytes = 9 * 1_048_576)],
		["files on another host", (doc) => (doc.vehicleMedia.variantBase = "https://elsewhere.example/m/")],
		["files without TLS", (doc) => (doc.vehicleMedia.variantBase = "http://cfm.example/vehicle-media/")],
		["no address for the files", (doc) => delete doc.vehicleMedia.variantBase],
	])("costs only the pictures when its section is %s", (_what, change) => {
		const broken = read(change);
		expect(broken.vehicleMedia).toBeNull();
		expect(broken.vehicleMediaFault?.code).toBe("vehicle_media_invalid");
		expect(broken.rest).toEqual(read().rest);
	});

	it("is still refused as a whole when a mandatory part of it is wrong", () => {
		expect(() => read((doc) => (doc.fitment.sha256 = "?"))).toThrow("fitment.sha256");
	});
});
