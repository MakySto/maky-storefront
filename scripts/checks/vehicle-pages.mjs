// Does every vehicle page offer, on the release CFM publishes today, exactly what the resolver offers?
//
//   pnpm check:vehicle-pages
//   pnpm check:vehicle-pages --manifest https://carfitmanager.com/media/fitment/releases/MANIFEST.json
//   pnpm check:vehicle-pages --file /path/to/maky_fitment_….json
//
// Reads the release manifest, takes the fitment dataset it names, checks the downloaded bytes against
// the manifest's SHA-256 and runs `src/lib/fitment/vehicle-page.check.test.ts` on it. The test walks
// every generation, year, roof and answer a customer can give and fails where a card could be added
// that the resolver does not offer, or where a set is listed that no application of it holds for.
//
// Not part of `pnpm test`: the default suite must not depend on the network or on a 30 MB download.
// `.github/workflows/vehicle-pages.yml` runs it on the live branch.
//
// Exit 0 = every page agrees. 1 = a page does not. 2 = could not run.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

const args = process.argv.slice(2);
const argOf = (flag, fallback) => {
	const i = args.indexOf(flag);
	return i === -1 ? fallback : args[i + 1];
};

const DEFAULT_MANIFEST = "https://carfitmanager.com/media/fitment/releases/MANIFEST.json";
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

const fail = (message) => {
	console.error(message);
	process.exit(2);
};

async function download(url) {
	let res;
	try {
		res = await fetch(url, { redirect: "error" });
	} catch (err) {
		fail(`could not fetch ${url}: ${err.message}`);
	}
	if (!res.ok) fail(`${url} returned ${res.status}`);
	return Buffer.from(await res.arrayBuffer());
}

let path = argOf("--file", null);
let scratch = null;

if (path) {
	if (!existsSync(path)) fail(`no such file: ${path}`);
} else {
	const manifestUrl = new URL(argOf("--manifest", DEFAULT_MANIFEST));
	console.log(`manifest ${manifestUrl}`);
	let manifest;
	try {
		manifest = JSON.parse((await download(manifestUrl)).toString("utf8"));
	} catch (err) {
		fail(`the manifest is not JSON: ${err.message}`);
	}
	const fitment = manifest?.fitment;
	if (!fitment) fail("the manifest names no fitment dataset");
	if (!FILE_NAME_RE.test(String(fitment.file))) fail("the manifest's fitment file is not a plain file name");
	if (!SHA256_RE.test(String(fitment.sha256))) fail("the manifest's fitment sha256 is not a SHA-256");
	// The same rule the server applies (`catalog-release/manifest.ts`): a file lives under `base`, and
	// `base` is HTTPS on the manifest's own origin.
	const base = new URL(String(manifest.base));
	if (base.protocol !== "https:" || base.origin !== manifestUrl.origin || !base.pathname.endsWith("/")) {
		fail(`the manifest's base ${base} is not an https directory on ${manifestUrl.origin}`);
	}
	const fileUrl = new URL(fitment.file, base);
	console.log(
		`manifest ${manifest.manifestVersion}, fitment ${fitment.datasetVersion} (release ${fitment.release})`,
	);
	const body = await download(fileUrl);
	const sha256 = createHash("sha256").update(body).digest("hex");
	if (sha256 !== fitment.sha256)
		fail(`${fitment.file}: sha256 ${sha256}, the manifest says ${fitment.sha256}`);
	scratch = mkdtempSync(join(tmpdir(), "maky-vehicle-pages-"));
	path = join(scratch, fitment.file);
	writeFileSync(path, body);
	console.log(`${body.length.toLocaleString("en-US")} bytes, sha256 matches\n`);
}

const result = spawnSync("pnpm", ["exec", "vitest", "run", "src/lib/fitment/vehicle-page.check.test.ts"], {
	stdio: "inherit",
	env: { ...process.env, MAKY_FITMENT_DATASET_PATH: path },
});

if (scratch) rmSync(scratch, { recursive: true, force: true });
process.exit(result.status === 0 ? 0 : result.status === 1 ? 1 : 2);
