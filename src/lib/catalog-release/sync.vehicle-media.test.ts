import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creditedPictures, vehiclePicture } from "@/lib/vehicle-media/released";

import {
	type Doc,
	type Harness,
	type ManifestSpec,
	type MediaFile,
	arrangeRelease,
	contentFile,
	fitmentFile,
	status as httpStatus,
	mediaFile,
} from "./fixtures/fake-cfm";
import { buildCatalogStatus } from "./status";
import {
	__resetReleaseState,
	inspectRelease,
	releaseSyncOnce,
	releasedContent,
	releasedFitment,
} from "./sync";

/**
 * The approved vehicle pictures, taken from CFM's release manifest while the shop runs (manifest 1.2.0).
 *
 * The real loader against a stand-in for CFM, on a clock the test moves. The question each case ends in is what a
 * page would show for the Audi A6 Avant C8, and whether the catalogue beside the pictures was left alone.
 */

const EXAMPLE = join(__dirname, "..", "vehicle-media", "fixtures", "vehicle-media.example.json");
const C8 = "veh:gn:f91e77b4-ad94-49dd-9a68-05b2b3c2345c";
const MODEL = "veh:md:d7f5602c-c7b2-4ba5-80c0-b3a02222ebb1";
const C8_MEDIA = "vm:5f0c1d9e-6a3b-4c57-9d21-0b7e4a1f8c80";
const NOW = Date.parse("2026-12-21T21:30:00Z");

/** The example list with C8's picture as the owner approves them: an own photo, so without a credit; for SK and DE. */
function list(release: number, change: (doc: Doc) => void = () => undefined): MediaFile {
	const doc = JSON.parse(readFileSync(EXAMPLE, "utf8")) as Doc;
	doc.id = `vehicle-media-test.${release}`;
	doc.items[0].credit = null;
	doc.items[0].markets = ["sk", "de"];
	change(doc);
	return mediaFile(release, doc);
}
const withdraw =
	(markets: string[] | null, keepItem = false) =>
	(doc: Doc) => {
		doc.revoked.push({ mediaId: C8_MEDIA, markets });
		if (!keepItem && markets === null) doc.items = [];
	};

const sk = contentFile("sk");
const fitment = fitmentFile();
let world: Harness;

const publish = (version: number, vehicleMedia?: MediaFile | null, edit?: ManifestSpec["edit"]) =>
	world.cfm.publish({
		version,
		targets: { sk: { file: sk, release: 1 } },
		fitment: { file: fitment, release: 1 },
		vehicleMedia,
		edit,
	});
const pass = (): Promise<void> => releaseSyncOnce();
const shown = (market = "sk", vehicleId = C8, kind: "model" | "generation" = "generation") =>
	vehiclePicture({ vehicleId, kind, market, language: "sk" });
const statusNow = () =>
	buildCatalogStatus(inspectRelease(), { content: () => null, fitment: () => null }, { operator: false });
const catalogueInUse = () => releasedContent("sk", "sk") !== null && releasedFitment() !== null;

beforeEach(() => {
	world = arrangeRelease();
	world.clock.now = NOW;
	process.env.MAKY_VEHICLE_MEDIA = "on";
	for (const method of ["log", "warn", "error"] as const)
		vi.spyOn(console, method).mockImplementation(() => undefined);
});

afterEach(() => {
	vi.restoreAllMocks();
	world.restore();
});

describe("old and new exports with pictures on and off", () => {
	it.each([
		["the older export, which has no section", undefined],
		["the new export before the first list", null],
	])("shows none and reports none for %s", async (_what, section) => {
		publish(1, section);
		await pass();
		expect(catalogueInUse()).toBe(true);
		expect(shown()).toBeNull();
		expect("vehicleMedia" in statusNow()).toBe(false);
	});

	it("ignores the new section while the switch is off: no download, no picture, nothing in the status", async () => {
		delete process.env.MAKY_VEHICLE_MEDIA;
		const pictures = list(1);
		publish(1, pictures);
		await pass();
		expect(catalogueInUse()).toBe(true);
		expect(world.cfm.count(pictures.name)).toBe(0);
		expect(shown()).toBeNull();
		expect("vehicleMedia" in statusNow()).toBe(false);
	});

	it("stops showing them as soon as the switch goes off", async () => {
		publish(1, list(1));
		await pass();
		expect(shown()).not.toBeNull();
		process.env.MAKY_VEHICLE_MEDIA = "off";
		expect(shown()).toBeNull();
	});
});

describe("a published list", () => {
	it("is in use after one pass, from the shop's own address and for this generation only", async () => {
		const pictures = list(1);
		publish(1, pictures);
		await pass();

		expect(shown()?.alt).toBe("Vzorový obrázok namiesto Audi A6 Avant C8");
		expect(shown()?.variants[0]).toEqual({
			url: "/vehicle-media/sk/maky_vehicle_media-a5da701589eadce9.avif",
			width: 320,
			height: 213,
			format: "avif",
		});
		expect(shown("sk", MODEL, "model")).toBeNull();
		expect(shown("us")).toBeNull();
		expect(statusNow().vehicleMedia).toEqual({
			id: "vehicle-media-test.1",
			release: 1,
			file: pictures.name,
			sha256: pictures.sha256,
			items: 1,
			revoked: 1,
			skipped: 0,
			state: "active",
			source: "manifest",
			activatedAt: new Date(NOW).toISOString(),
			error: null,
		});
	});

	it("is fetched once, however often the manifest changes for another reason", async () => {
		const pictures = list(1);
		publish(1, pictures);
		await pass();
		publish(2, pictures);
		await pass();
		expect(world.cfm.count(pictures.name)).toBe(1);
	});

	it("stays when a later manifest names none: a picture is taken away by a list, not by a missing section", async () => {
		publish(1, list(1));
		await pass();
		publish(2, null);
		await pass();
		expect(shown()).not.toBeNull();
	});

	it("shows a free picture, and names its author on the market's page of authors only while it may be shown", async () => {
		const free = {
			author: "A",
			title: "T.jpg",
			sourceUrl: "https://photos.example/1",
			license: { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
			modified: true,
		};
		publish(
			1,
			list(1, (doc) => (doc.items[0].credit = free)),
		);
		await pass();
		expect(shown()?.credited).toBe(true);
		expect(creditedPictures("sk")).toEqual([
			{ mediaId: C8_MEDIA, vehicleId: C8, aiEdited: true, credit: free },
		]);
		expect(creditedPictures("fr")).toEqual([]);
		publish(
			2,
			list(2, (doc) => (doc.revoked.push({ mediaId: C8_MEDIA, markets: null }), (doc.items = []))),
		);
		await pass();
		expect(creditedPictures("sk")).toEqual([]);
	});

	it("ends at the instant its rights do, with no new list", async () => {
		publish(
			1,
			list(1, (doc) => (doc.items[0].validTo = "2026-12-31T23:00:00Z")),
		);
		await pass();
		world.clock.now = Date.parse("2026-12-31T22:59:59Z");
		expect(shown()).not.toBeNull();
		world.clock.now += 1000;
		expect(shown()).toBeNull();
	});

	it("loses both of two pictures that claim one place, and nothing else", async () => {
		publish(
			1,
			list(1, (doc) =>
				doc.items.push({ ...doc.items[0], mediaId: "vm:00000000-0000-4000-8000-000000000001" }),
			),
		);
		await pass();
		expect(shown()).toBeNull();
		expect(statusNow().vehicleMedia).toMatchObject({ state: "active", items: 0, skipped: 2 });
	});
});

describe("a list that must not be used", () => {
	it.each<[string, (pictures: MediaFile) => void, string]>([
		["cannot be fetched", (p) => world.cfm.override(p.name, () => httpStatus(404)), "file_unreachable"],
		[
			"has other bytes than the manifest names",
			(p) => world.cfm.add({ name: p.name, bytes: p.bytes.map((byte, i) => (i === 40 ? byte ^ 1 : byte)) }),
			"vehicle_media_invalid",
		],
		[
			"has another size",
			(p) => world.cfm.add({ name: p.name, bytes: p.bytes.subarray(1) }),
			"file_size_mismatch",
		],
	])("leaves the held one in use and the catalogue alone when it %s", async (_what, spoil, code) => {
		publish(1, list(1));
		await pass();
		const next = list(2, withdraw(["de"]));
		publish(2, next);
		spoil(next);
		await pass();

		expect(shown("de")).not.toBeNull();
		expect(statusNow().vehicleMedia).toMatchObject({ release: 1, state: "stale", error: { code } });
		expect(statusNow().content.targets.sk).toMatchObject({ state: "active", error: null });
		expect(statusNow().fitment).toMatchObject({ state: "active", error: null });

		// Tried again after the wait, not on every poll, and taken as soon as it is right.
		await pass();
		expect(world.cfm.count(next.name)).toBe(1);
		world.cfm.restore(next.name);
		world.cfm.add(next);
		world.clock.now += 31_000;
		await pass();
		expect(shown("de")).toBeNull();
		expect(statusNow().vehicleMedia).toMatchObject({ release: 2, state: "active", error: null });
	});

	it("costs only the pictures when the first one is damaged: the text and the dataset of the manifest are taken", async () => {
		publish(1, list(1), (document) => (document.vehicleMedia.variantBase = "https://elsewhere.example/m/"));
		await pass();
		expect(catalogueInUse()).toBe(true);
		expect(shown()).toBeNull();
		expect(statusNow().vehicleMedia).toMatchObject({
			state: "missing",
			source: "none",
			error: { code: "vehicle_media_invalid" },
		});
	});
});

describe("a withdrawal", () => {
	it("in Germany alone takes the picture from Germany and leaves it elsewhere", async () => {
		publish(1, list(1));
		await pass();
		expect(shown("de")).not.toBeNull();
		publish(2, list(2, withdraw(["de"])));
		await pass();
		expect(shown("de")).toBeNull();
		expect(shown("sk")).not.toBeNull();
	});

	it("is taken before a market's text, which can be minutes behind it", async () => {
		publish(1, list(1));
		await pass();
		const next = contentFile("sk", "b");
		let shownWhileTextLoads: unknown = "not asked";
		world.cfm.override(next.name, () => {
			shownWhileTextLoads = shown();
			return httpStatus(503);
		});
		world.cfm.publish({
			version: 2,
			targets: { sk: { file: next, release: 2 } },
			vehicleMedia: list(2, withdraw(null)),
		});
		await pass();
		expect(shownWhileTextLoads).toBeNull();
	});

	it("outlives a return to an earlier release: the old number is refused without a download", async () => {
		const first = list(1);
		publish(1, first);
		await pass();
		publish(2, list(2, withdraw(null)));
		await pass();
		expect(shown()).toBeNull();
		world.cfm.forget();

		publish(3, first);
		await pass();
		expect(shown()).toBeNull();
		expect(world.cfm.count(first.name)).toBe(0);
		expect(statusNow().vehicleMedia).toMatchObject({ release: 2, state: "stale" });
	});

	it("outlives an old list published under a new number", async () => {
		publish(1, list(1, withdraw(null)));
		await pass();
		publish(2, list(2));
		await pass();
		expect(statusNow().vehicleMedia).toMatchObject({ release: 2, state: "active" });
		expect(shown()).toBeNull();
	});
});

describe("a restart", () => {
	let dir: string;
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "maky-vehicle-media-"));
		process.env.MAKY_RELEASE_CACHE_DIR = dir;
	});
	afterEach(() => rm(dir, { recursive: true, force: true }));

	/** A new process on the same disk, with CFM not answering. */
	async function rebootWithoutCfm(): Promise<void> {
		__resetReleaseState();
		world.cfm.override("MANIFEST.json", () => httpStatus(503));
		await pass();
		world.cfm.restore("MANIFEST.json");
	}

	it("begins from the list last verified", async () => {
		publish(1, list(1));
		await pass();
		await rebootWithoutCfm();
		expect(shown()).not.toBeNull();
		expect(statusNow().vehicleMedia).toMatchObject({ release: 1, state: "active" });
	});

	it("remembers a withdrawal the kept list no longer names", async () => {
		publish(1, list(1, withdraw(null)));
		await pass();
		publish(2, list(2));
		await pass();
		await rebootWithoutCfm();
		expect(statusNow().vehicleMedia).toMatchObject({ release: 2 });
		expect(shown()).toBeNull();
	});

	it("keeps what it knows through a time with the switch off, and shows nothing of it then", async () => {
		publish(1, list(1, withdraw(["de"])));
		await pass();
		process.env.MAKY_VEHICLE_MEDIA = "off";
		await rebootWithoutCfm();
		publish(2, list(2));
		world.cfm.publish({ version: 3, targets: { sk: { file: contentFile("sk", "b"), release: 2 } } });
		await pass();
		expect(shown()).toBeNull();

		process.env.MAKY_VEHICLE_MEDIA = "on";
		await rebootWithoutCfm();
		expect(shown("sk")).not.toBeNull();
		expect(shown("de")).toBeNull();
	});

	it("does not take back a list published on another origin than the pointer's", async () => {
		publish(1, list(1));
		await pass();
		process.env.MAKY_RELEASE_MANIFEST_URL = "https://other.example/MANIFEST.json";
		__resetReleaseState();
		await pass();
		expect(shown()).toBeNull();
	});
});
