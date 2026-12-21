import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import manifestExample from "@/lib/catalog-release/fixtures/manifest-1.1.0.example.json";
import { manifestSelfSha256, parseManifest } from "@/lib/catalog-release/manifest";

import {
	type VehicleKind,
	type VehicleMediaEntry,
	type VehicleMediaList,
	parseVehicleMedia,
	takeVehicleMedia,
	vehicleMediaFor,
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
const EXAMPLE_SHA256 = "1e8474b9c7841f38f11b7977db9ad55235d88d91f220e286888eb7b5752fb3e0";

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

describe("the manifest that names the list, read by the shop as it is today", () => {
	const POINTER = "https://cfm.example/media/fitment/releases/MANIFEST.json";

	function read(change: (doc: Doc) => void) {
		const doc = structuredClone(manifestExample) as Doc;
		change(doc);
		doc.selfSha256 = manifestSelfSha256(doc);
		const result = parseManifest(new TextEncoder().encode(JSON.stringify(doc, null, 1)), POINTER);
		if (!result.ok) throw new Error(result.fault.message);
		const { selfSha256: _own, ...rest } = result.manifest;
		return rest;
	}

	it("is taken, with every other section unchanged", () => {
		const today = read(() => undefined);
		const next = read((doc) => {
			doc.schemaVersion = "1.2.0";
			doc.vehicleMedia = {
				...entryFor(EXAMPLE, "vehicle-media-example.2"),
				contract: { schema: "maky.vehicle-media/1" },
			};
		});
		expect(next).toEqual(today);
	});

	it("is taken even when the new section is nonsense", () => {
		expect(() => read((doc) => (doc.vehicleMedia = "?"))).not.toThrow();
	});
});
