import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	type Doc,
	type Harness,
	VARIANT_BASE,
	arrangeRelease,
	contentFile,
	mediaFile,
	respond,
	status as httpStatus,
} from "@/lib/catalog-release/fixtures/fake-cfm";
import { releaseSyncOnce } from "@/lib/catalog-release/sync";
import { __forgetVehicleMediaFiles } from "@/lib/vehicle-media/files";

vi.mock("next/server", () => ({ connection: async () => undefined }));

import { GET } from "./route";

/**
 * `/vehicle-media/<market>/<file>`: what a browser gets for a picture's address, with the real loader and the real
 * list behind it. A withdrawal has to hold for the address itself, because a page saved before it still names it.
 */

const EXAMPLE = join(process.cwd(), "src/lib/vehicle-media/fixtures/vehicle-media.example.json");
const C8_MEDIA = "vm:5f0c1d9e-6a3b-4c57-9d21-0b7e4a1f8c80";
const NOW = Date.parse("2026-12-21T21:30:00Z");
/** Stands in for the picture: the route checks bytes against the list, it does not decode them. */
const PICTURE = new TextEncoder().encode("an approved picture of the C8, 320 px wide");
const SHA256 = createHash("sha256").update(PICTURE).digest("hex");
const FILE = `maky_vehicle_media-${SHA256.slice(0, 16)}.webp`;

let world: Harness;

async function publish(release: number, change: (doc: Doc) => void = () => undefined): Promise<void> {
	const doc = JSON.parse(readFileSync(EXAMPLE, "utf8")) as Doc;
	doc.id = `vehicle-media-test.${release}`;
	doc.items[0].credit = null;
	doc.items[0].markets = ["sk", "de"];
	doc.items[0].variants = [
		{ file: FILE, sha256: SHA256, bytes: PICTURE.byteLength, width: 320, height: 213, format: "webp" },
	];
	change(doc);
	world.cfm.publish({
		version: release,
		targets: { sk: { file: contentFile("sk"), release: 1 } },
		vehicleMedia: mediaFile(release, doc),
	});
	await releaseSyncOnce();
}

const get = (market = "sk", file = FILE) =>
	GET(new Request(`https://maky.store/vehicle-media/${market}/${encodeURIComponent(file)}`), {
		params: Promise.resolve({ market, file }),
	});
const asked = () => world.cfm.count(VARIANT_BASE + FILE);

beforeEach(async () => {
	world = arrangeRelease();
	world.clock.now = NOW;
	process.env.MAKY_VEHICLE_MEDIA = "on";
	__forgetVehicleMediaFiles();
	for (const method of ["log", "warn", "error"] as const)
		vi.spyOn(console, method).mockImplementation(() => undefined);
	world.cfm.override(VARIANT_BASE + FILE, () => respond(PICTURE));
	await publish(1);
});

afterEach(() => {
	vi.restoreAllMocks();
	world.restore();
});

describe("an approved picture", () => {
	it("is handed out with its type and a short life in the CDN, and read from CFM once", async () => {
		const [first, second] = await Promise.all([get(), get("de")]);
		const third = await get();
		for (const res of [first, second, third]) {
			expect(res.status).toBe(200);
			expect(new Uint8Array(await res.arrayBuffer())).toEqual(PICTURE);
		}
		expect(Object.fromEntries(first.headers)).toEqual({
			"content-type": "image/webp",
			"content-length": String(PICTURE.byteLength),
			"cache-control": "public, max-age=86400, s-maxage=300",
			"x-content-type-options": "nosniff",
			"x-robots-tag": "noindex",
		});
		expect(asked()).toBe(1);
	});
});

describe("a refusal", () => {
	const refused = async (res: Response) => {
		expect(res.status).toBe(404);
		expect(res.headers.get("cache-control")).toBe("no-store");
		expect(await res.text()).toBe("Not Found");
	};

	it("answers every name the list does not hold, without asking CFM for it", async () => {
		for (const file of ["other.webp", "../MANIFEST.json", "maky_vehicle_media-0000000000000000.svg", ""])
			await refused(await get("sk", file));
		await refused(await get("us"));
		await refused(await get("SK"));
		expect(world.cfm.hits.filter((hit) => hit.url.startsWith(VARIANT_BASE))).toEqual([]);
	});

	it("follows a withdrawal at once, although this process still holds the bytes", async () => {
		expect((await get()).status).toBe(200);
		await publish(2, (doc) => {
			doc.items = [];
			doc.revoked.push({ mediaId: C8_MEDIA, markets: null });
		});
		await refused(await get());
	});

	it("follows a withdrawal in Germany at the German address only", async () => {
		await publish(2, (doc) => doc.revoked.push({ mediaId: C8_MEDIA, markets: ["de"] }));
		await refused(await get("de"));
		expect((await get("sk")).status).toBe(200);
	});

	it("holds after a return to the list from before the withdrawal", async () => {
		await publish(2, (doc) => doc.revoked.push({ mediaId: C8_MEDIA, markets: null }));
		await publish(3);
		await refused(await get());
	});

	it("comes with the end of the rights, with no new list", async () => {
		await publish(2, (doc) => (doc.items[0].validTo = "2026-12-31T23:00:00Z"));
		expect((await get()).status).toBe(200);
		world.clock.now = Date.parse("2026-12-31T23:00:00Z");
		await refused(await get());
	});

	it("wins over a file that was on its way when the withdrawal arrived", async () => {
		let answer: (res: Response) => void = () => undefined;
		world.cfm.override(VARIANT_BASE + FILE, () => new Promise((resolve) => (answer = resolve)));
		const waiting = get();
		await vi.waitFor(() => expect(asked()).toBe(1));
		await publish(2, (doc) => doc.revoked.push({ mediaId: C8_MEDIA, markets: null }));
		answer(respond(PICTURE));
		await refused(await waiting);
	});

	it("is the answer for everything while the switch is off", async () => {
		process.env.MAKY_VEHICLE_MEDIA = "off";
		await refused(await get());
	});
});

describe("a file CFM does not hand over as approved", () => {
	it.each<[string, () => Response]>([
		["is missing", () => httpStatus(404)],
		["has other bytes of the same length", () => respond(PICTURE.map((byte) => byte ^ 1))],
		["is longer than the list says", () => respond("x".repeat(PICTURE.byteLength + 1))],
	])("is not shown when it %s, and is asked for again only after a while", async (_what, answer) => {
		world.cfm.override(VARIANT_BASE + FILE, answer);
		const res = await get();
		expect(res.status).toBe(503);
		expect(res.headers.get("cache-control")).toBe("no-store");
		await get();
		expect(asked()).toBe(1);

		world.cfm.override(VARIANT_BASE + FILE, () => respond(PICTURE));
		world.clock.now += 31_000;
		expect((await get()).status).toBe(200);
	});
});
