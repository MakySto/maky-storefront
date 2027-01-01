import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
	createWorld,
	OLD_BUILD_PAGES,
	OLD_KEPT_CACHE,
	OLD_RUNTIME_CACHE,
	OLD_RUNTIME_PAGES,
	waitForHttp,
	type World,
} from "./__fixtures__/deploy-world/world";

/**
 * scripts/ops/deploy-production.sh, run for real against a box made of small programs that do what
 * pm2, nginx and the app do (see __fixtures__/deploy-world/world.ts). What is asserted is what a
 * customer would have met and what the box looks like afterwards, for the deploy that goes well and
 * for a failure at every step that can fail.
 *
 * Every deploy here takes several seconds because the script really waits for servers to boot.
 */

const SLOW = 120_000;
const BRIDGE_APP = "maky-storefront-bridge";
const LIVE_APP = "maky-storefront";

let world: World | undefined;
afterEach(async () => {
	await world?.dispose();
	world = undefined;
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Every file under `dir` with its content, so "the live build was not touched" can mean byte for byte.
 * `cache/` is left out: a running server writes there (ISR shells, optimised images) all the time.
 * `skip` names files (relative to `dir`) to leave out as well.
 */
function treeSignature(dir: string, skip: readonly string[] = []): string {
	const files = readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => join(entry.parentPath, entry.name))
		.filter((file) => !file.slice(dir.length).startsWith("/cache/"))
		.filter((file) => !skip.includes(file.slice(dir.length + 1)))
		.sort();
	const hash = createHash("sha1");
	for (const file of files) {
		hash.update(file.slice(dir.length));
		hash.update(readFileSync(file));
	}
	return `${files.length} files, ${hash.digest("hex")}`;
}

const read = (path: string) => readFileSync(path, "utf8");
const liveBuildId = (w: World) => read(join(w.app, ".next/BUILD_ID"));
const liveTree = (w: World) => treeSignature(join(w.app, ".next"));
/** The live tree as it is before a deploy, minus the pages the server rendered itself: what its snapshot holds once slimmed. */
const liveBuildOnly = (w: World) => treeSignature(join(w.app, ".next"), OLD_RUNTIME_PAGES);

/**
 * The snapshot a deploy leaves (CLAUDE.md §13.3.1): the build it displaced, byte for byte, without what the server added
 * while it ran (pages the build never made, the optimised images, the compile cache).
 */
function expectSlimSnapshot(w: World, snapshot: string | undefined, buildOnly: string) {
	expect(snapshot).toBeTruthy();
	const dir = join(w.rollbacks, snapshot ?? "");
	expect(
		treeSignature(dir),
		"everything the displaced build had is there, and nothing was changed in it",
	).toBe(buildOnly);
	for (const file of OLD_BUILD_PAGES)
		expect(existsSync(join(dir, file)), `${file} was made by the build`).toBe(true);
	for (const file of OLD_RUNTIME_PAGES) expect(existsSync(join(dir, file)), `${file} was not`).toBe(false);
	for (const file of OLD_RUNTIME_CACHE)
		expect(existsSync(join(dir, file)), `${file} is made again on demand`).toBe(false);
	for (const file of OLD_KEPT_CACHE)
		expect(existsSync(join(dir, file)), `${file} is the build's own`).toBe(true);
	expect(existsSync(join(dir, "server/app/cz-czk")), "the directory a runtime market left empty").toBe(false);
	expect(existsSync(join(dir, "server/app/sk-eur")), "the directory that holds the build's own files").toBe(
		true,
	);
}

/** A rollback puts back the tree as the displaced server left it: slimming is after the commit point, never before it. */
function expectOldServerFilesBack(w: World) {
	for (const file of [...OLD_BUILD_PAGES, ...OLD_RUNTIME_PAGES, ...OLD_RUNTIME_CACHE, ...OLD_KEPT_CACHE]) {
		expect(existsSync(join(w.app, ".next", file)), file).toBe(true);
	}
}

/** The optimised image the displaced server had made, with the bytes the fixture gave it. */
const OLD_IMAGE = "cache/images/key1/60.1.etag.up.webp";
const OLD_IMAGE_BYTES = `old ${OLD_IMAGE}\n`;
/** The fixture's app says when a process has indexed the image cache it found, where, and how many images were in it. */
const IMAGE_INDEX = (port: number, tree: "app" | "build", entries: number) =>
	new RegExp(`^image index built on ${port} in ${tree}: ${entries} entries$`);

/**
 * The optimised images of the displaced build serve the new one (CLAUDE.md §13.3.1): moved into it, bytes untouched,
 * and no longer in the snapshot, which `expectSlimSnapshot` looks at.
 */
function expectImagesCarried(w: World, run: { out: string }) {
	expect(read(join(w.app, ".next", OLD_IMAGE)), "the image the old server made is in the live build").toBe(
		OLD_IMAGE_BYTES,
	);
	expect(plain(run.out)).toContain("the optimised images of the displaced build are in the new one");
	expect(plain(run.out)).toMatch(/taken over from the displaced build: 1 images, \d+ MB/);
	expect(plain(run.out)).toMatch(/maky-storefront answered an image after \d+s: its index of them is built/);
	expect(readFileSync(w.env.DEPLOY_LOG!, "utf8")).toMatch(
		/^images: {3}carried over: 1 images, \d+ MB; maky-storefront answered an image after \d+s$/m,
	);
}

/** What the build that goes live is made of: its pages, and not the compile cache `next start` never reads. */
function expectLiveWithoutCompileCache(w: World) {
	expect(existsSync(join(w.app, ".next/server/app/index.html")), "the pages the build made are live").toBe(
		true,
	);
	expect(existsSync(join(w.app, ".next/cache/turbopack")), "the compile cache is not installed").toBe(false);
}

function deployMeta(w: World): Record<string, string> {
	const text = readFileSync(join(w.app, ".next/MAKY_DEPLOY_META"), "utf8");
	return Object.fromEntries(
		text
			.split("\n")
			.filter((line) => line.includes("="))
			.map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
	);
}

function upstreamState(w: World): string {
	if (!existsSync(w.upstreamFile)) return "absent";
	return /^# state: (.+)$/m.exec(readFileSync(w.upstreamFile, "utf8"))?.[1] ?? "unknown";
}

const snapshots = (w: World) => readdirSync(w.rollbacks).filter((name) => name.startsWith(".next.rollback-"));
const head = (w: World) =>
	spawnSync("git", ["rev-parse", "HEAD"], { cwd: w.app, encoding: "utf8" }).stdout.trim();
/** The next.config.js the live process read when it started. */
const liveConfig = async (w: World) => (await fetch(`${w.canonicalUrl}/sk`)).headers.get("x-fixture-config");
/** The live build comes from a commit of this checkout, and the commit being deployed changes next.config.js. */
function withNewConfiguration(w: World): string {
	w.commitFiles({ "next.config.js": "the old configuration\n" });
	const live = head(w);
	writeFileSync(join(w.app, ".next/MAKY_DEPLOY_META"), `git_sha=${live}\nbuild_id=old-build\n`);
	w.commitFiles({ "next.config.js": "the new configuration\n" });
	return live;
}
/**
 * The release of 2027-01-01: the live build asks for its images in the widths of old and has no redirects, the
 * commit being deployed offers seven and redirects the others. Returns what the new build has compiled in.
 */
const OLD_WIDTHS = [64, 96, 384, 750, 828, 1080, 1920, 3840];
const NEW_WIDTHS = [64, 128, 256, 384, 640, 1200, 1920];
const RETIRED = "32>64,48>64,96>128,750>1200,828>1200,1080>1200,2048>1920,3840>1920";
function withFewerWidths(w: World): string {
	w.commitFiles({ "next.config.js": "every width\n" });
	writeFileSync(join(w.app, ".next/MAKY_DEPLOY_META"), `git_sha=${head(w)}\nbuild_id=old-build\n`);
	writeFileSync(join(w.app, ".next/FAKE_BEHAVIOR"), `asks=${OLD_WIDTHS.join(",")}\n`);
	w.commitFiles({ "next.config.js": `widths: ${NEW_WIDTHS.join(" ")}\n` });
	return `asks=${NEW_WIDTHS.join(",")}\nretired=${RETIRED}\n`;
}
const pm2 = (w: World, ...args: string[]) => spawnSync("pm2", args, { env: w.env, encoding: "utf8" });
const count = (lines: string[], pattern: RegExp) => lines.filter((line) => pattern.test(line)).length;

/** Index of the first line matching each pattern, each searched after the one before; fails if one is missing. */
function inOrder(lines: string[], ...patterns: RegExp[]): number[] {
	const found: number[] = [];
	let from = 0;
	for (const pattern of patterns) {
		const at = lines.findIndex((line, i) => i >= from && pattern.test(line));
		expect(at, `${pattern} should follow line ${from} in:\n${lines.join("\n")}`).toBeGreaterThanOrEqual(0);
		found.push(at);
		from = at + 1;
	}
	return found;
}

const lastIndex = (lines: string[], pattern: RegExp) => lines.findLastIndex((line) => pattern.test(line));

const PM2_STOP_LIVE = /^pm2 stop maky-storefront \[/;
const PM2_DELETE_LIVE = /^pm2 delete maky-storefront \[/;
// The live process is registered afresh, from a clean environment, as the bridge is: `pm2 start npm ...`, with the logs of the
// record it replaces. Not `pm2 start maky-storefront`, which starts a process again from the record PM2 holds.
const PM2_START_LIVE =
	/^pm2 start npm --name maky-storefront --cwd \S+( --output \S+)?( --error \S+)? -- start -- -p \d+ \[/;
const PM2_START_BRIDGE = /^pm2 start npm --name maky-storefront-bridge /;
const PM2_DELETE_BRIDGE = /^pm2 delete maky-storefront-bridge/;
/** What the fixture's live record holds from the shell that registered it, as the real one held an agent session's variables. */
const POLLUTION = [
	"CLAUDE_FAKE_SECRET",
	"CLAUDE_CODE_SESSION_ID",
	"ANTHROPIC_BASE_URL",
	"NEXT_PUBLIC_FIXTURE_FLAG",
];
/** The values of those, which must not be printed anywhere: the deploy names variables and never says what they hold. */
const POLLUTION_VALUES = [
	"must-not-reach-the-bridge",
	"fixture-session",
	"fixture.invalid",
	"stored-with-the-process",
];
/** The whole line, as `plain` text: a count and the verdict, so that nothing else (a value, say) can ride along on it. */
const CLEAN_ENVIRONMENT_REPORT = (who: string) =>
	new RegExp(
		`^==> environment of ${who} \\(pid \\d+\\): \\d+ names, none looks like a credential, none hides a value of \\.env$`,
		"m",
	);
/** The script colours `warn:` and `==>` whatever its output goes to; a person reads the text without the codes. */
const ESCAPE = String.fromCharCode(27);
const plain = (text: string) => text.replace(new RegExp(`${ESCAPE}\\[[0-9;]*m`, "g"), "");
/** A made-up process table laid out as /proc is: a directory a pid with `comm`, `cwd` (a link) and `environ` (NUL separated). */
function processTable(
	root: string,
	processes: { pid: number; comm: string; cwd?: string; environ?: string }[],
): string {
	mkdirSync(root, { recursive: true });
	for (const { pid, comm, cwd, environ } of processes) {
		const dir = join(root, String(pid));
		mkdirSync(dir);
		writeFileSync(join(dir, "comm"), `${comm}\n`);
		if (cwd) symlinkSync(realpathSync(cwd), join(dir, "cwd"));
		if (environ !== undefined) writeFileSync(join(dir, "environ"), environ);
	}
	return root;
}
const BUILD_IN_SCRATCH = /^pnpm build in \S+\/build( |$)/;
const BUILD_IN_LIVE_TREE = /^pnpm build in \S+\/app( |$)/;
const NGINX_RELOAD = /^systemctl reload nginx/;

async function bridgeWorld(): Promise<World> {
	world = await createWorld();
	const installed = world.installNginx();
	expect(installed.code, installed.out).toBe(0);
	return world;
}

async function plainWorld(): Promise<World> {
	world = await createWorld();
	return world;
}

/** The commit being deployed carries the module that reads the category list from Saleor (storefront PR #28). */
const withLiveCategories = (w: World) => w.commitFiles({ "src/lib/live-categories.ts": "export {};\n" });

const sha = (release: number) => String(release).repeat(64).slice(0, 64);

/**
 * What GET /api/catalog/status serves (src/lib/catalog-release/status.ts), cut down to what the deploy reads:
 * whether the process follows the release manifest, and the release it took for one market and for the
 * fitment dataset. `null` is a process that took nothing from the manifest yet.
 */
function catalogStatus(
	release: number | null,
	{ follows = true, fitment = release }: { follows?: boolean; fitment?: number | null } = {},
): string {
	const file = (n: number | null) =>
		n === null
			? { file: null, sha256: null, release: null, state: "missing", source: "none" }
			: { file: `release-${n}.json`, sha256: sha(n), release: n, state: "active", source: "manifest" };
	return JSON.stringify({
		artifact: "MAKY_STOREFRONT_CATALOG_STATUS",
		schemaVersion: "1.0.0",
		process: { bootId: `fixture-${release}` },
		capabilities: { contentByTarget: follows },
		content: { targets: { "sk-SK": file(release) } },
		fitment: follows ? file(fitment) : null,
	});
}

/** The process customers are on already serves a document: it sits in the live build, which the fake app reads per request. */
const liveServes = (w: World, doc: string) =>
	writeFileSync(join(w.app, ".next/FAKE_CATALOG_STATUS.json"), doc);

const staleTypes = ["src/gql/graphql.ts", "src/checkout/graphql/generated/index.ts"];

/** Types of an earlier commit in the live checkout, where gitignored build output lives. */
function seedStaleTypes(w: World) {
	for (const rel of staleTypes) {
		mkdirSync(dirname(join(w.app, rel)), { recursive: true });
		writeFileSync(join(w.app, rel), "types of an earlier commit\n");
	}
}

const typesIn = (w: World) => staleTypes.map((rel) => read(join(w.app, rel)));
const gitStatus = (w: World) =>
	spawnSync("git", ["status", "--porcelain"], { cwd: w.app, encoding: "utf8" }).stdout;

/** Runs the deploy while two clients keep asking for the home page, the way customers do. */
async function deployUnderLoad(w: World, args: string[], extraEnv: Record<string, string> = {}) {
	const mark = w.events().length;
	const load = w.startLoad(w.customerUrl());
	await sleep(300);
	const result = await w.run(args, extraEnv);
	await sleep(300);
	const customers = await load.stop();
	const lines = w
		.events()
		.slice(mark)
		.map((event) => event.text);
	// The deploy never saves PM2's list: ~/.pm2/dump.pm2 is clean, and a save made before the live process is registered
	// afresh would write the old record, with the environment of an agent's SSH session, into it (CLAUDE.md §13.2.1).
	expect(
		lines.filter((line) => /^pm2 save/.test(line)),
		"the deploy must not run pm2 save",
	).toEqual([]);
	return { ...result, customers, lines, mark };
}

type Run = Awaited<ReturnType<typeof deployUnderLoad>>;

/** What a deploy that stopped before it touched the live process has to look like afterwards. */
function expectLiveSiteUntouched(w: World, before: string, run: Run) {
	expect(
		run.lines.filter(
			(line) => PM2_STOP_LIVE.test(line) || PM2_DELETE_LIVE.test(line) || PM2_START_LIVE.test(line),
		),
		run.out,
	).toEqual([]);
	expect(liveBuildId(w)).toBe("old-build");
	expect(liveTree(w)).toBe(before);
	expect(snapshots(w)).toEqual([]);
	expect(w.pm2(LIVE_APP)).toBe("online");
	expect(w.pm2(BRIDGE_APP)).toBe("absent");
	expect(existsSync(w.build), "the scratch tree is removed").toBe(false);
	expect(run.customers.failures, "customers saw no error").toEqual([]);
}

describe("deploy-production.sh, bridge: nginx prepared", () => {
	it(
		"builds beside the live site, moves customers onto a verified bridge, swaps, and moves them back",
		async () => {
			const w = await bridgeWorld();
			w.setCtl("hero");
			const buildOnly = liveBuildOnly(w);
			// The live process starts out the way the real one was found: carrying what the shell that registered it held.
			for (const name of POLLUTION) expect(w.processEnvNames(LIVE_APP)).toContain(name);
			const run = await deployUnderLoad(w, ["-m", "fixture deploy"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("switching with: bridge");
			// A 503 on the narrower image must not abort the second width or either gate.
			expect(readFileSync(join(w.root, "hero.log"), "utf8").trim().split("\n")).toEqual(
				[w.ports.bridge, w.ports.canonical].flatMap((port) => [`${port} 1200`, `${port} 1920`]),
			);
			expect(run.out).not.toContain("Terminated");
			expect(run.out).toMatch(/customers: 0 of \d+ probe requests failed/);
			expect(run.out).toContain("POST_DEPLOY_FAILED: none");

			// What customers met: no error, served by the bridge in the middle and by the live process either side.
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			expect(run.customers.total).toBeGreaterThan(100);
			expect(run.customers.upstreams[`127.0.0.1:${w.ports.bridge}`]).toBeGreaterThan(0);
			expect(run.customers.upstreams[`127.0.0.1:${w.ports.canonical}`]).toBeGreaterThan(0);

			// The order that makes it safe.
			inOrder(
				run.lines,
				BUILD_IN_SCRATCH,
				PM2_START_BRIDGE,
				IMAGE_INDEX(w.ports.bridge, "build", 0), // the bridge has no images of its own to begin with
				NGINX_RELOAD, // customers to the bridge
				PM2_STOP_LIVE,
				PM2_DELETE_LIVE, // the record the process was registered with goes ...
				PM2_START_LIVE, // ... and it is registered again
				IMAGE_INDEX(w.ports.canonical, "app", 1), // it has indexed the images it took over ...
				NGINX_RELOAD, // ... before customers are back
				PM2_DELETE_BRIDGE,
			);
			// The optimised images the old server had made went into the new build, and the home photo the live process
			// warmed in its gate went in beside them. Nothing of them was ever in the tree the bridge served.
			expectImagesCarried(w, run);
			expect(read(join(w.app, ".next/cache/images/hero-1920/60.1.etag.up.avif"))).toBe(
				`made on ${w.ports.canonical}\n`,
			);
			expect(count(run.lines, IMAGE_INDEX(w.ports.bridge, "build", 1))).toBe(0);
			expect(count(run.lines, /^pnpm build in /)).toBe(1);
			expect(count(run.lines, BUILD_IN_LIVE_TREE)).toBe(0);
			expect(count(run.lines, NGINX_RELOAD)).toBe(2);
			// /opt belongs to root on the real box: the scratch directory is created with sudo, and its last step
			// (rmdir) is removed with sudo, while the tree in it is never deleted recursively with it.
			expect(run.lines.some((line) => new RegExp(`^sudo install -d .* ${w.build}$`).test(line))).toBe(true);
			expect(run.lines).toContain(`sudo rmdir -- ${w.build}`);
			expect(run.lines.filter((line) => /^sudo rm /.test(line) && line.includes(w.build))).toEqual([]);
			// The scratch tree is configured as the live one is: every env file Next reads, and none of the backups.
			expect(run.lines.find((line) => BUILD_IN_SCRATCH.test(line))).toContain(
				"envfiles=.env,.env.production",
			);

			// The bridge and the live process are both registered from a clean environment: what the live process
			// carried before (an agent session's variables, kept in its PM2 record through every deploy) is gone.
			const bridgeStart = run.lines.find((line) => PM2_START_BRIDGE.test(line)) ?? "";
			expect(bridgeStart).toContain("secret-visible=no");
			// And it is started the way the live process is: `next start -p <port>` and nothing after the port. With
			// -H 127.0.0.1 Next answered every market page with a redirect to itself (the first rehearsal on the
			// box); the fake app reproduces that, so a -H here would also stop this deploy at the bridge's readiness.
			expect(bridgeStart).toMatch(new RegExp(` -- start -- -p ${w.ports.bridge} \\[secret-visible=no\\]$`));
			const liveStart = run.lines.find((line) => PM2_START_LIVE.test(line)) ?? "";
			expect(liveStart).toMatch(new RegExp(` -- start -- -p ${w.ports.canonical} \\[secret-visible=no\\]$`));
			expect(run.lines.find((line) => PM2_STOP_LIVE.test(line))).toContain("secret-visible=yes");
			expect(liveStart).not.toContain(" -H ");

			// What it was started with now is what starting it takes and nothing an agent session held, and the deploy says so,
			// the names and never the values, for the bridge and the live process alike.
			const environment = w.processEnvNames(LIVE_APP);
			for (const name of POLLUTION) expect(environment).not.toContain(name);
			expect(environment).toContain("PATH");
			expect(plain(run.out)).toMatch(CLEAN_ENVIRONMENT_REPORT("the bridge"));
			expect(plain(run.out)).toMatch(CLEAN_ENVIRONMENT_REPORT(LIVE_APP));
			expect(plain(run.out)).not.toMatch(/warn: environment of/);
			for (const value of POLLUTION_VALUES) expect(run.out).not.toContain(value);
			// The live process is the one the report names, and not another next-server on the box.
			expect(Number(/environment of maky-storefront \(pid (\d+)\)/.exec(run.out)?.[1])).toBe(w.pid(LIVE_APP));

			// The box afterwards.
			const id = liveBuildId(w);
			expect(id).not.toBe("old-build");
			expect(deployMeta(w)).toMatchObject({ build_id: id, git_sha: head(w) });
			const server = JSON.parse(readFileSync(join(w.app, ".next/required-server-files.json"), "utf8")) as {
				appDir: string;
				config: { outputFileTracingRoot: string };
			};
			expect(server.appDir).toBe(w.app);
			expect(server.config.outputFileTracingRoot).toBe(w.app);
			expect(readFileSync(join(w.app, ".next/required-server-files.js"), "utf8")).toContain(w.app);
			expect(readFileSync(join(w.app, ".next/required-server-files.js"), "utf8")).not.toContain(w.build);
			const html = await (await fetch(`${w.canonicalUrl}/sk`)).text();
			expect(html).toContain(`app-${id}.css`);

			// What the bridge printed stays beside the build log, for whoever wants to know how it went.
			expect(read(`${w.env.BUILD_LOG}.bridge-out`)).toContain("[market-state]");

			// The bridge wrote into the tree it served (that is what a server does); what went into the live
			// directory is the copy taken before it ever started, so nothing of the bridge's is in it.
			const writers = new Set(read(join(w.app, ".next/cache/touched.log")).split("\n").filter(Boolean));
			expect([...writers]).toEqual([w.app]);

			const [snapshot] = snapshots(w);
			expect(snapshots(w)).toHaveLength(1);
			expect(snapshot).toMatch(/^\.next\.rollback-0000000-old-build-\d{8}T\d{6}Z$/);
			// The displaced build is kept whole, minus what its server added while it ran; the build that went live
			// carries no compile cache. Both are decided after the commit point and before the log is written.
			expectSlimSnapshot(w, snapshot, buildOnly);
			expectLiveWithoutCompileCache(w);
			expect(plain(run.out)).toContain("the build that goes live is made without its compile cache");
			expect(plain(run.out)).toMatch(
				/slim-next-dir: .*\.next\.rollback-0000000-old-build-\S+\n.*never made +removed 6 files/,
			);
			inOrder(
				plain(run.out).split("\n"),
				/^=== verify — nginx and the public URL ===$/,
				/^=== slim the snapshot ===$/,
				/^=== record ===$/,
				/^=== prune snapshots ===$/,
			);

			expect(w.pm2(LIVE_APP)).toBe("online");
			expect(w.pm2(BRIDGE_APP)).toBe("absent");
			expect(existsSync(w.build)).toBe(false);
			expect(upstreamState(w)).toBe("canonical-only");

			const log = readFileSync(w.env.DEPLOY_LOG!, "utf8");
			expect(log).toContain("flow:     bridge");
			expect(log).toContain("downtime: 0s for customers");
			expect(log).toMatch(/probes:   0 of \d+ probe requests failed/);
			expect(log).toContain("note:     fixture deploy");
			// What the next reader of the log needs to see a disk filling: the size of what was kept, and what is left.
			expect(log).toMatch(/^snapshot: \.next\.rollback-0000000-old-build-\S+ \(\d+ MB\)$/m);
			expect(log).toMatch(/^disk: +\d+ MB free$/m);
		},
		SLOW,
	);

	it(
		"clears a bridge an earlier run left registered, and goes on",
		async () => {
			const w = await bridgeWorld();
			expect(
				pm2(
					w,
					"start",
					"npm",
					"--name",
					BRIDGE_APP,
					"--cwd",
					w.app,
					"--",
					"start",
					"--",
					"-p",
					String(w.ports.bridge),
				).status,
			).toBe(0);
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("left by an earlier run");
			inOrder(run.lines, PM2_DELETE_BRIDGE, /^pnpm build in /, PM2_START_BRIDGE, PM2_DELETE_BRIDGE);
			expect(w.pm2(BRIDGE_APP)).toBe("absent");
			expect(run.customers.failures).toEqual([]);
		},
		SLOW,
	);

	it(
		"does not touch a bridge that nginx may be sending customers to, even to rehearse",
		async () => {
			const w = await bridgeWorld();
			expect(
				pm2(
					w,
					"start",
					"npm",
					"--name",
					BRIDGE_APP,
					"--cwd",
					w.app,
					"--",
					"start",
					"--",
					"-p",
					String(w.ports.bridge),
				).status,
			).toBe(0);
			await waitForHttp(`http://127.0.0.1:${w.ports.bridge}/sk`);
			expect(w.tool(["set", "bridge-primary"]).code).toBe(0);
			const run = await deployUnderLoad(w, ["--rehearse"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("customers may be on it");
			expect(count(run.lines, PM2_DELETE_BRIDGE)).toBe(0);
			expect(w.pm2(BRIDGE_APP)).toBe("online");
			expect(upstreamState(w)).toBe("bridge-primary");
			expect(run.customers.failures).toEqual([]);
		},
		SLOW,
	);

	it(
		"does not start a bridge blind when PM2's list cannot be read",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			w.setCtl("pm2-jlist-garbage");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("cannot read PM2's process list");
			expect(count(run.lines, /^pnpm build /)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"records the commit it built, not the one the checkout moved to while it was building",
		async () => {
			const w = await bridgeWorld();
			const built = head(w);
			w.setCtl("commit-during-build");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(head(w)).not.toBe(built);
			expect(deployMeta(w).git_sha).toBe(built);
			expect(readFileSync(w.env.DEPLOY_LOG!, "utf8")).toContain(`git:      ${built.slice(0, 7)}`);
			expect(run.out).toContain(`deployed ${built.slice(0, 7)} as BUILD_ID`);
		},
		SLOW,
	);

	it(
		"leaves the live site alone when the build fails",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			w.setCtl("build-fail");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("pnpm build failed");
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expect(count(run.lines, PM2_START_BRIDGE)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
			expect(upstreamState(w)).toBe("canonical-only");
		},
		SLOW,
	);

	it(
		"refuses a build that carries its own location, before anything is switched",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			w.setCtl("build-leaks-path");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("the build carries its own location");
			expect(run.out).toContain("leak.txt");
			expect(count(run.lines, PM2_START_BRIDGE)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"does not send a single customer to a bridge that fails the gate",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			// The build's stylesheet is a 404 when it is served from the scratch directory.
			w.setCtl("next-behavior", "css404in=build\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toMatch(/404/);
			expect(count(run.lines, PM2_START_BRIDGE)).toBe(1);
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
			expect(upstreamState(w)).toBe("canonical-only");
		},
		SLOW,
	);

	it(
		"does not send customers to a bridge that never comes up",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			// The home page answers 500, so the bridge is never "ready".
			w.setCtl("next-behavior", "failhome=1\n");
			const run = await deployUnderLoad(w, ["-m", "x"], { READY_TIMEOUT_S: "3" });

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("the bridge did not answer");
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);

			// The bridge and its scratch tree are gone by now; what it wrote is the only evidence of why it was not ready.
			const bridgeLog = `${w.env.BUILD_LOG}.bridge-out`;
			expect(run.out).toContain(`the last lines of ${bridgeLog}`);
			expect(run.out).toContain(`bridge log: ${bridgeLog}`);
			expect(read(bridgeLog)).toContain("[market-state]");

			// And it says what the bridge answered, not only that it did not answer: the first rehearsal on the box
			// ended on "did not answer within 120s", with a log that held nothing about a request.
			// (The first probe may meet a process that has not opened its port yet, so the message says first and last.)
			expect(run.out).toMatch(/the last: HTTP 500, 4 B|every probe got: HTTP 500, 4 B/);
			expect(run.out).toMatch(/the bridge as PM2 sees it: status=online restarts=0 up=\d+ s pid=\d+/);
			expect(run.out).toContain("takes connections");
			expect(run.out).toContain("/robots.txt: 200");
			expect(run.out).toContain("HTTP/1.1 500 Internal Server Error");
			expect(run.out).toMatch(/first 300 bytes of its body:\s+boom/);
		},
		SLOW,
	);

	it(
		"names the redirect a bridge answers with instead of the page",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			w.setCtl("next-behavior", "homestatus=308\nhomelocation=http://127.0.0.1:1/somewhere-else\n");
			const run = await deployUnderLoad(w, ["-m", "x"], { READY_TIMEOUT_S: "3" });

			expect(run.code, run.out).toBe(1);
			expect(run.out).toMatch(
				/(the last|every probe got): HTTP 308, redirecting to http:\/\/127\.0\.0\.1:1\/somewhere-else/,
			);
			expect(run.out).toMatch(/location: http:\/\/127\.0\.0\.1:1\/somewhere-else/i);
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"names a bridge that redirects to the very address it was asked for",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			// What the first rehearsal on the box met (next start -H 127.0.0.1): /sk answered 301 with Location: /sk.
			w.setCtl("next-behavior", "homestatus=301\nhomelocation=/sk\n");
			const run = await deployUnderLoad(w, ["-m", "x"], { READY_TIMEOUT_S: "3" });

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain(
				`HTTP 301, redirecting to the very address it was asked for (http://127.0.0.1:${w.ports.bridge}/sk)`,
			);
			expect(run.out).toMatch(/location: \/sk/i);
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"keeps the fixture honest: its app answers as next start -H 127.0.0.1 did on the box, and as it does without",
		async () => {
			const w = await bridgeWorld();
			const url = `http://127.0.0.1:${w.ports.bridge}`;
			const start = (...host: string[]) =>
				pm2(
					w,
					"start",
					"npm",
					"--name",
					"host-probe",
					"--cwd",
					w.app,
					"--",
					"start",
					"--",
					"-p",
					String(w.ports.bridge),
					...host,
				);

			expect(start("-H", "127.0.0.1").status).toBe(0);
			await waitForHttp(`${url}/robots.txt`);
			const redirected = await fetch(`${url}/sk`, { redirect: "manual" });
			expect(redirected.status).toBe(301);
			expect(redirected.headers.get("location")).toBe("/sk");
			expect(redirected.headers.get("x-middleware-rewrite")).toBe(
				`http://localhost:${w.ports.bridge}/sk-eur`,
			);
			expect((await fetch(`${url}/sk/products`, { redirect: "manual" })).status).toBe(301);
			expect((await fetch(`${url}/robots.txt`)).status).toBe(200);
			expect(pm2(w, "delete", "host-probe").status).toBe(0);

			expect(start().status).toBe(0);
			await waitForHttp(`${url}/sk`);
			expect((await fetch(`${url}/sk`, { redirect: "manual" })).status).toBe(200);
			expect(pm2(w, "delete", "host-probe").status).toBe(0);
		},
		SLOW,
	);

	it(
		"says when the answer of a bridge is cut off after its 200",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			// A stream that dies after the shell: curl has the status line and a piece of the body, then the connection drops.
			w.setCtl("next-behavior", "cut=/sk\n");
			const run = await deployUnderLoad(w, ["-m", "x"], { READY_TIMEOUT_S: "3" });

			expect(run.code, run.out).toBe(1);
			expect(run.out).toMatch(/HTTP 200, then the transfer failed after \d+ B \(curl exit (18|56)/);
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"says when nothing comes of a bridge that PM2 reports as online",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			w.setCtl(`pm2-never-listen-${BRIDGE_APP}`);
			const run = await deployUnderLoad(w, ["-m", "x"], { READY_TIMEOUT_S: "3" });

			expect(run.code, run.out).toBe(1);
			expect(run.out).toMatch(/no HTTP answer \(curl exit 7: .*Failed to connect/i);
			expect(run.out).toContain("the bridge as PM2 sees it: status=online");
			expect(run.out).toContain("refuses connections");
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"reports a body cut short as 000 and not as the 200 that preceded it",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			// The page is fine and ready; one of the gate's static files is cut off after its status line.
			w.setCtl("next-behavior", "cut=/robots.txt\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toMatch(/static asset \/robots\.txt answered 000\b/);
			expect(run.out).not.toContain("200000");
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"stops before touching the live process when nginx will not switch",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			w.setCtl("nginx-t-fail-when-bridge-primary");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("nginx would not switch to the bridge");
			expect(run.out).toContain("nginx -t refused the configuration");
			expectLiveSiteUntouched(w, before, run);
			expect(upstreamState(w)).toBe("canonical-only");
		},
		SLOW,
	);

	it(
		"puts the old build back, and only then moves customers, when the swapped-in build fails its gate",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			// Fine on the bridge; the stylesheet is a 404 once the same build is served from the live directory.
			w.setCtl("next-behavior", "css404in=app\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("deploy failed before the commit point");
			expect(run.out).toContain("previous build is back up");
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);

			// The live process was stopped and started twice (the swap, then the restore) and customers were
			// moved back after the second start, never before.
			expect(count(run.lines, PM2_STOP_LIVE)).toBeGreaterThanOrEqual(2);
			expect(count(run.lines, PM2_START_LIVE)).toBe(2);
			expect(lastIndex(run.lines, NGINX_RELOAD)).toBeGreaterThan(lastIndex(run.lines, PM2_START_LIVE));
			expect(lastIndex(run.lines, PM2_DELETE_BRIDGE)).toBeGreaterThan(lastIndex(run.lines, NGINX_RELOAD));

			expect(liveBuildId(w)).toBe("old-build");
			expect(liveTree(w)).toBe(before);
			expectOldServerFilesBack(w);
			// The optimised images had gone into the new build; they came back with the old one, untouched.
			inOrder(
				plain(run.out).split("\n"),
				/the optimised images of the displaced build are in the new one/,
				/the optimised images went back into the snapshot/,
				/previous build is back up/,
			);
			expect(read(join(w.app, ".next", OLD_IMAGE))).toBe(OLD_IMAGE_BYTES);
			expect(snapshots(w)).toEqual([]);
			expect(w.pm2(LIVE_APP)).toBe("online");
			expect(w.pm2(BRIDGE_APP)).toBe("absent");
			expect(existsSync(w.build)).toBe(false);
			expect(upstreamState(w)).toBe("canonical-only");
			expect(run.customers.upstreams[`127.0.0.1:${w.ports.canonical}`]).toBeGreaterThan(0);
			// The old build is served by a process registered afresh, not by a start from the record that held the session's variables.
			for (const name of POLLUTION) expect(w.processEnvNames(LIVE_APP)).not.toContain(name);
		},
		SLOW,
	);

	it(
		"keeps customers on the verified bridge when the old build cannot be brought back, and can be recovered by hand",
		async () => {
			const w = await bridgeWorld();
			// After the swap the live process will not start at all, so neither the new build nor the restore comes up.
			w.setCtl("pm2-fail-start-maky-storefront");
			const run = await deployUnderLoad(w, ["-m", "x"], { RESTORE_TIMEOUT_S: "3" });

			expect(run.code, run.out).toBe(71);
			expect(run.out).toContain("CRITICAL: the deploy failed AND the restore failed");
			expect(run.out).toContain("customers are on the bridge");
			expect(run.out).toContain("must stay until");

			// Nobody saw it: the bridge went on serving the new, verified build.
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			expect(w.pm2(BRIDGE_APP)).toBe("online");
			expect(upstreamState(w)).toBe("bridge-primary");
			expect(existsSync(join(w.build, ".maky-scratch")), "the scratch tree stays under the bridge").toBe(
				true,
			);
			expect(liveBuildId(w)).toBe("old-build");
			expect((await fetch(`${w.customerUrl()}`)).status).toBe(200);

			// The recovery the message prints: register the live process again (PM2 may have lost its record), move
			// customers back, remove the bridge.
			const hint = /if PM2 no longer lists it: (.+)/.exec(run.out)?.[1];
			expect(hint, run.out).toContain(`pm2 start npm --name ${LIVE_APP} --cwd ${w.app}`);
			w.clearCtl("pm2-fail-start-maky-storefront");
			const registered = spawnSync("bash", ["-c", hint ?? "false"], { env: w.env, encoding: "utf8" });
			expect(registered.status, registered.stderr).toBe(0);
			await waitForHttp(`${w.canonicalUrl}/sk`);
			const back = w.tool(["set", "canonical-only"]);
			expect(back.code, back.out).toBe(0);
			expect(upstreamState(w)).toBe("canonical-only");
			expect(pm2(w, "delete", BRIDGE_APP).status).toBe(0);
			expect((await fetch(`${w.customerUrl()}`)).status).toBe(200);
		},
		SLOW,
	);

	it(
		"reports exit 75, leaves the verified bridge in front, and refuses the next deploy until it is put right",
		async () => {
			const w = await bridgeWorld();
			// nginx takes the switch to the bridge but refuses to go back.
			w.setCtl("nginx-t-fail-when-canonical-only");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(75);
			expect(run.out).toContain("POST_DEPLOY_FAILED:");
			expect(run.out).toContain("customers back on maky-storefront, bridge stopped");
			expect(run.out).toContain("customers are still on the bridge");
			expect(count(run.out.split("\n"), /customers are still on the bridge/)).toBe(1);
			// It was asked first before the commit point, with every shard still to read: they stayed on the bridge for that too.
			expect(plain(run.out)).toContain("nginx would not take customers back to maky-storefront yet");
			expect(plain(run.out)).toContain(
				"=== gate — every sitemap shard on maky-storefront, customers still on the bridge ===",
			);
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);

			// The new build is live and verified on the live process; the bridge, which serves the same build, stays in front.
			expect(liveBuildId(w)).not.toBe("old-build");
			expect(w.pm2(LIVE_APP)).toBe("online");
			expect(w.pm2(BRIDGE_APP)).toBe("online");
			expect(upstreamState(w)).toBe("bridge-primary");
			expect(existsSync(w.build)).toBe(true);

			// An unfinished earlier deploy is not something to deploy on top of.
			const next = await w.run(["-m", "again"]);
			expect(next.code, next.out).toBe(1);
			expect(next.out).toContain("an earlier deploy did not finish");
			expect(next.out).toContain("set canonical-only");

			// The recovery the message prints.
			w.clearCtl("nginx-t-fail-when-canonical-only");
			const back = w.tool(["set", "canonical-only"]);
			expect(back.code, back.out).toBe(0);
			expect(pm2(w, "delete", BRIDGE_APP).status).toBe(0);
			expect(upstreamState(w)).toBe("canonical-only");
			expect((await fetch(w.customerUrl())).status).toBe(200);
		},
		SLOW,
	);

	it(
		"rehearses: builds aside, runs the bridge, passes the gate, and switches nothing",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			const run = await deployUnderLoad(w, ["--rehearse"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("rehearsal passed");
			expect(run.out).toContain("the bridge and");
			inOrder(run.lines, BUILD_IN_SCRATCH, PM2_START_BRIDGE, PM2_DELETE_BRIDGE);
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expect(count(run.lines, /^nginx /)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
			expect(upstreamState(w)).toBe("canonical-only");
			expect(existsSync(w.env.DEPLOY_LOG!), "a rehearsal writes nothing to the deployment log").toBe(false);
		},
		SLOW,
	);

	// The hero warm-up is a courtesy to the first visitor. Whatever the image optimizer does, the gate
	// that decides the deploy goes on: a failed image is the first case of this file, these are the two
	// ways it can take its time.
	it(
		"waits three seconds for a hero image that never answers, does not ask for the second, and passes the gate",
		async () => {
			const w = await bridgeWorld();
			w.setCtl("hero", "silent\n");
			const run = await deployUnderLoad(w, ["--rehearse"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("rehearsal passed");
			expect(run.out).toContain("[hero] 1200w unavailable");
			// The helper gave up by itself, so the deploy has nothing to warn about, and the wider image was left alone.
			expect(run.out).not.toContain("optional hero image warm-up skipped");
			expect(readFileSync(join(w.root, "hero.log"), "utf8").trim().split("\n")).toEqual([
				`${w.ports.bridge} 1200`,
			]);
		},
		SLOW,
	);

	it(
		"cuts off a hero image that never ends after six seconds, says so, and passes the gate",
		async () => {
			const w = await bridgeWorld();
			w.setCtl("hero", "endless\n");
			const run = await deployUnderLoad(w, ["--rehearse"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("rehearsal passed");
			expect(run.out).toContain("optional hero image warm-up skipped");
			expect(readFileSync(join(w.root, "hero.log"), "utf8").trim().split("\n")).toEqual([
				`${w.ports.bridge} 1200`,
			]);
		},
		SLOW,
	);

	it(
		"says it was left behind, in its exit code, when a rehearsal cannot clean up",
		async () => {
			const w = await bridgeWorld();
			// A bridge nobody can delete: the rehearsal passes but must not claim the box is clean.
			w.setCtl("pm2-fail-delete-maky-storefront-bridge");
			const run = await deployUnderLoad(w, ["--rehearse"]);

			expect(run.code, run.out).toBe(75);
			expect(run.out).toContain("left maky-storefront-bridge");
			expect(run.out).not.toContain("the bridge and");
			expect(w.pm2(BRIDGE_APP)).toBe("online");
			expect(run.customers.failures).toEqual([]);
		},
		SLOW,
	);

	it(
		"prints the plan on a dry run and changes nothing",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			const run = await deployUnderLoad(w, ["--dry-run"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("Flow: bridge");
			expect(run.out).toContain("customers move to the bridge");
			expect(run.out).toContain(`register ${LIVE_APP} afresh from a clean environment`);
			expect(run.out).toContain("without cache/turbopack");
			expect(run.out).toContain("slim the snapshot");
			expect(run.out).toContain("move the optimised images of the displaced build into the new one");
			expect(run.out).toContain(
				`once ${LIVE_APP} is up, wait for it to answer one image (up to 120s, warn only)`,
			);
			expect(count(run.lines, /^pnpm build /)).toBe(0);
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expect(count(run.lines, /^pm2 (stop|start|delete|restart)/)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"restarts instead of bridging when asked to, even with nginx prepared",
		async () => {
			const w = await bridgeWorld();
			const run = await deployUnderLoad(w, ["--mode", "restart", "-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("switching with: restart");
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expect(count(run.lines, PM2_START_BRIDGE)).toBe(0);
			expect(liveBuildId(w)).not.toBe("old-build");
		},
		SLOW,
	);
});

describe("deploy-production.sh, bridge: no catalogue walk on it, and customers back on the live process before every shard is read", () => {
	/** What the box's .env holds on production: the queue of the live process, and the sitemap warm-up on. */
	const productionLikeDotenv = (w: World) =>
		appendFileSync(join(w.app, ".env"), "SALEOR_MAX_CONCURRENT_REQUESTS=6\nMAKY_SITEMAP_PREWARM=1\n");
	const ALL_SHARDS = [
		"/sitemaps/sk-pages-1.xml",
		"/sitemaps/sk-products-1.xml",
		"/sitemaps/cz-products-1.xml",
	];
	const SLOW_SHARD = "/sitemaps/cz-products-1.xml";
	const askedBy = (w: World, port: number) =>
		w
			.sitemapRequests()
			.filter((request) => request.port === port)
			.map((request) => request.path);
	/** When the n-th nginx reload of this run was asked for (epoch seconds): 1 sends customers to the bridge, 2 back. */
	const reloadAt = (w: World, run: Run, n: number) =>
		w
			.events()
			.slice(run.mark)
			.filter((event) => NGINX_RELOAD.test(event.text))[n - 1]?.t ?? Number.NaN;
	const eventAt = (w: World, run: Run, pattern: RegExp) =>
		w
			.events()
			.slice(run.mark)
			.find((event) => pattern.test(event.text))?.t ?? Number.NaN;
	/** When the live process was asked for the slow shard (epoch seconds), and which process answered customers meanwhile. */
	function whileTheSlowShardWasRead(w: World, run: Run) {
		const asked = w.sitemapRequests().find((r) => r.port === w.ports.canonical && r.path === SLOW_SHARD);
		expect(asked, "the live process read the shard of the market it walks last").toBeTruthy();
		const from = (asked?.t ?? 0) * 1000 + 500;
		const to = (asked?.t ?? 0) * 1000 + 2500;
		const served = run.customers.requests.filter((r) => r.at >= from && r.at <= to);
		expect(served.length, "customers kept asking while it was read").toBeGreaterThan(5);
		return { askedAt: asked?.t ?? Number.NaN, upstreams: new Set(served.map((r) => r.upstream)) };
	}

	it(
		"walks no catalogue on the bridge, gives it the queue of .env, and brings customers back before the live process reads every shard",
		async () => {
			const w = await bridgeWorld();
			productionLikeDotenv(w);
			// The live process on the new build takes 3 s for the shard of one market: its own catalogue walk, which took
			// 902 s on the box (PR 164) while customers waited on the bridge for it.
			w.setCtl("next-behavior", "shardslowin=app\nshardslowms=3000\n");
			const run = await deployUnderLoad(w, ["-m", "handback"]);

			expect(run.code, run.out).toBe(0);
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			const out = plain(run.out);

			// The bridge gets one setting over .env, the warm-up, and is not reported as shadowing .env. Its queue is what
			// .env says, read back from what it printed at boot.
			expect(out).toContain("==> the bridge is given, on purpose and over .env: MAKY_SITEMAP_PREWARM=0");
			expect(out).not.toContain("SALEOR_MAX_CONCURRENT_REQUESTS=3");
			expect(out).toMatch(CLEAN_ENVIRONMENT_REPORT("the bridge"));
			expect(out).not.toMatch(/warn: environment of the bridge/);
			// The fixture's app has no .env reader: with nothing in its environment it prints the default of src/lib/graphql.ts.
			expect(out).toContain(
				"==> the bridge's Saleor queue: 6 slots (its own boot line; BRIDGE_SALEOR_MAX_CONCURRENT is empty, so what .env says)",
			);
			expect(read(`${w.env.BUILD_LOG}.bridge-out`)).toContain("[saleor-queue] max_concurrent=6 ");
			const live = w.processEnvNames(LIVE_APP);
			expect(live).not.toContain("SALEOR_MAX_CONCURRENT_REQUESTS");
			expect(live).not.toContain("MAKY_SITEMAP_PREWARM");

			// The bridge read the index and the one product shard of the smoke market, nothing else of the sitemap.
			expect(new Set(askedBy(w, w.ports.bridge))).toEqual(
				new Set(["/sitemap.xml", "/sitemaps/sk-products-1.xml"]),
			);
			// The live process: the same two with customers on the bridge, every shard once they were back on it.
			const back = reloadAt(w, run, 2);
			const liveRequests = w.sitemapRequests().filter((r) => r.port === w.ports.canonical);
			expect(new Set(liveRequests.filter((r) => r.t < back).map((r) => r.path))).toEqual(
				new Set(["/sitemap.xml", "/sitemaps/sk-products-1.xml"]),
			);
			const after = liveRequests.filter((r) => r.t > back).map((r) => r.path);
			for (const shard of ALL_SHARDS) expect(after).toContain(shard);
			expect(out).toContain("sitemap: parsed as XML, 15 <loc> elements");

			// While the live process read the slow shard, customers were on it and not on the bridge; the bridge stood by
			// until the commit point, and only then went.
			const { askedAt, upstreams } = whileTheSlowShardWasRead(w, run);
			expect([...upstreams]).toEqual([`127.0.0.1:${w.ports.canonical}`]);
			expect(eventAt(w, run, PM2_DELETE_BRIDGE)).toBeGreaterThan(askedAt + 2.5);
			expect(count(run.lines, NGINX_RELOAD)).toBe(2);
			inOrder(
				out.split("\n"),
				/^=== gate — the live process on the new build, customers still on the bridge ===$/,
				/^==> sitemap: every shard and the floor of \d+ URLs are read on maky-storefront once customers are back on it/,
				/^=== customers → maky-storefront \(the bridge stands by until the commit point\) ===$/,
				/^==> customers are back on maky-storefront: they were on the bridge for \d+s$/,
				/^=== gate — every sitemap shard on maky-storefront, customers back on it, the bridge standing by ===$/,
				/^==> sitemap: every shard read on maky-storefront in \d+s$/,
				/^==> local gate passed — maky-storefront was swapped in \d+s behind the bridge/,
				/^==> bridge stopped$/,
			);

			// The deployment log says how the bridge ran, how long customers were on it, and how long the run took.
			const log = read(w.env.DEPLOY_LOG!);
			expect(log).toContain(
				"bridge:   MAKY_SITEMAP_PREWARM=0; sitemap gate index and one shard; every shard on maky-storefront once customers are back on it",
			);
			const window = Number(
				/^window:   customers were on the bridge for (\d+)s \(LIVE_FULL_SITEMAP=after-handback\)$/m.exec(
					log,
				)?.[1],
			);
			expect(window).toBeGreaterThanOrEqual(0);
			expect(window, "the window ends before the slow shard is read").toBeLessThanOrEqual(
				Math.ceil(askedAt - reloadAt(w, run, 1)),
			);
			expect(log).toMatch(/took:     \d+s from the start of the run to this record/);
			expect(log).toContain("downtime: 0s for customers");
		},
		SLOW,
	);

	it(
		"puts customers on the bridge again and rolls back, before the commit point, a shard that fails once they are back",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			// The bridge's tree answers every shard; the same build served from the live directory fails one.
			w.setCtl("next-behavior", "shard500in=app\n");
			w.setCtl("hero");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			const out = plain(run.out);
			// The new build had the old server's optimised images and added the home photo to them while it was live.
			// Both are in the old build again: an image is the same file whichever of the two builds asks for it.
			expect(out).toContain("the optimised images went back into the snapshot");
			expect(read(join(w.app, ".next", OLD_IMAGE))).toBe(OLD_IMAGE_BYTES);
			expect(read(join(w.app, ".next/cache/images/hero-1920/60.1.etag.up.avif"))).toBe(
				`made on ${w.ports.canonical}\n`,
			);
			expect(out).toContain("/sitemap.xml or one of its shards is broken");
			expect(out).toContain("deploy failed before the commit point");
			expect(out).toContain("=== customers → bridge again, while the previous build is put back ===");
			expect(out).toContain("customers are on the bridge again");
			expect(out).toContain("previous build is back up");
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			expect(askedBy(w, w.ports.bridge)).not.toContain(SLOW_SHARD);

			// Back to the live process, the broken shard, onto the bridge, the old build put back, customers back on it.
			inOrder(
				run.lines,
				PM2_START_BRIDGE,
				NGINX_RELOAD, // customers to the bridge
				PM2_START_LIVE, // the new build
				NGINX_RELOAD, // customers back on it
				NGINX_RELOAD, // customers onto the bridge again
				PM2_STOP_LIVE,
				PM2_START_LIVE, // the old build
				NGINX_RELOAD, // customers back on it
				PM2_DELETE_BRIDGE,
			);
			expect(count(run.lines, NGINX_RELOAD)).toBe(4);
			const broken = w.sitemapRequests().find((r) => r.port === w.ports.canonical && r.path === SLOW_SHARD);
			expect(broken?.t).toBeGreaterThan(reloadAt(w, run, 2));
			expect(broken?.t).toBeLessThan(reloadAt(w, run, 3));

			expect(liveBuildId(w)).toBe("old-build");
			expect(liveTree(w)).toBe(before);
			expect(snapshots(w)).toEqual([]);
			expect(w.pm2(LIVE_APP)).toBe("online");
			expect(w.pm2(BRIDGE_APP)).toBe("absent");
			expect(existsSync(w.build)).toBe(false);
			expect(upstreamState(w)).toBe("canonical-only");
		},
		SLOW,
	);

	it(
		"still rolls back, with the gap of a restart, when nginx will not put customers on the bridge again",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			w.setCtl("next-behavior", "shard500in=app\nshardslowin=app\nshardslowms=2500\n");
			const mark = w.events().length;
			const load = w.startLoad(w.customerUrl());
			await sleep(300);
			const running = w.run(["-m", "x"]);
			// Once customers are back on the live process, nginx stops taking the bridge.
			const deadline = Date.now() + 90_000;
			while (
				w
					.events()
					.slice(mark)
					.filter((event) => NGINX_RELOAD.test(event.text)).length < 2 &&
				Date.now() < deadline
			) {
				await sleep(50);
			}
			w.setCtl("nginx-t-fail-when-bridge-primary");
			const result = await running;
			await sleep(300);
			const customers = await load.stop();

			expect(result.code, result.out).toBe(1);
			const out = plain(result.out);
			expect(out).toContain(
				"nginx would not put customers on the bridge: they meet the gap of the restore on maky-storefront",
			);
			expect(out).toContain("previous build is back up");
			expect(liveBuildId(w)).toBe("old-build");
			expect(liveTree(w)).toBe(before);
			expect(w.pm2(LIVE_APP)).toBe("online");
			expect(w.pm2(BRIDGE_APP)).toBe("absent");
			expect(existsSync(w.build)).toBe(false);
			expect(upstreamState(w)).toBe("canonical-only");
			// Whatever customers met came after the broken shard, in the restore, and not before.
			const broken = w.sitemapRequests().find((r) => r.port === w.ports.canonical && r.path === SLOW_SHARD);
			for (const failure of customers.failures) expect(failure.at).toBeGreaterThan((broken?.t ?? 0) * 1000);
			expect((await fetch(w.customerUrl())).status).toBe(200);
		},
		SLOW,
	);

	it(
		"gives the bridge the queue it is asked to, and says so when it runs another",
		async () => {
			const w = await bridgeWorld();
			productionLikeDotenv(w);
			const given = await deployUnderLoad(w, ["-m", "x"], { BRIDGE_SALEOR_MAX_CONCURRENT: "3" });
			expect(given.code, given.out).toBe(0);
			expect(plain(given.out)).toContain(
				"==> the bridge is given, on purpose and over .env: SALEOR_MAX_CONCURRENT_REQUESTS=3 MAKY_SITEMAP_PREWARM=0",
			);
			expect(plain(given.out)).toContain("==> the bridge's Saleor queue: 3 slots (its own boot line)");
			expect(read(w.env.DEPLOY_LOG!)).toContain(
				"bridge:   SALEOR_MAX_CONCURRENT_REQUESTS=3 MAKY_SITEMAP_PREWARM=0; sitemap gate index and one shard",
			);
			expect(w.processEnvNames(LIVE_APP)).not.toContain("SALEOR_MAX_CONCURRENT_REQUESTS");

			// Something between the deploy and the process sets the queue again (here a daemon whose environment reaches
			// what it starts): the number the bridge prints is the one that counts.
			w.setCtl("pm2-leak-env", "SALEOR_MAX_CONCURRENT_REQUESTS=5\n");
			const leaked = await deployUnderLoad(w, ["-m", "y"], { BRIDGE_SALEOR_MAX_CONCURRENT: "3" });
			expect(leaked.code, leaked.out).toBe(0);
			expect(plain(leaked.out)).toContain(
				"warn: the bridge's Saleor queue is 5 slots, not the 3 it was given (its own boot line: [saleor-queue] max_concurrent=5 min_delay_ms=0)",
			);
		},
		SLOW,
	);

	it(
		"keeps customers on the bridge while every shard is read, when asked to: the order of PR 164, and before it",
		async () => {
			const w = await bridgeWorld();
			productionLikeDotenv(w);
			w.setCtl("next-behavior", "shardslowin=app\nshardslowms=3000\n");
			const run = await deployUnderLoad(w, ["-m", "x"], {
				BRIDGE_SITEMAP_PREWARM: "",
				BRIDGE_SITEMAP_GATE: "full",
				LIVE_FULL_SITEMAP: "behind-bridge",
			});

			expect(run.code, run.out).toBe(0);
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			const out = plain(run.out);
			expect(out).not.toContain("on purpose and over .env");
			const bridgeAsked = askedBy(w, w.ports.bridge);
			for (const shard of ALL_SHARDS) expect(bridgeAsked).toContain(shard);

			// Every shard was read on the live process before customers went back to it, and they waited on the bridge.
			const back = reloadAt(w, run, 2);
			const liveAsked = w.sitemapRequests().filter((r) => r.port === w.ports.canonical);
			for (const shard of ALL_SHARDS)
				expect(liveAsked.filter((r) => r.t < back).map((r) => r.path)).toContain(shard);
			const { upstreams } = whileTheSlowShardWasRead(w, run);
			expect([...upstreams]).toEqual([`127.0.0.1:${w.ports.bridge}`]);
			expect(out).not.toContain("the bridge stands by");

			const log = read(w.env.DEPLOY_LOG!);
			expect(log).toContain(
				"bridge:   nothing over .env; sitemap gate every shard; every shard on maky-storefront with customers on the bridge",
			);
			expect(log).toMatch(
				/^window:   customers were on the bridge for \d+s \(LIVE_FULL_SITEMAP=behind-bridge\)$/m,
			);
		},
		SLOW,
	);

	it(
		"rehearses with the same bridge, and says that a rehearsal reads one shard",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			const run = await deployUnderLoad(w, ["--rehearse"]);

			expect(run.code, run.out).toBe(0);
			const out = plain(run.out);
			expect(out).toContain("the bridge is given, on purpose and over .env: MAKY_SITEMAP_PREWARM=0");
			expect(out).toContain("sitemap: a rehearsal reads no other shard");
			expect(new Set(askedBy(w, w.ports.bridge))).toEqual(
				new Set(["/sitemap.xml", "/sitemaps/sk-products-1.xml"]),
			);
			expect(askedBy(w, w.ports.canonical)).toEqual([]);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"shows the order and the bridge's settings in the plan, and refuses a setting that would not do what it says before anything starts",
		async () => {
			const w = await bridgeWorld();
			const plan = await deployUnderLoad(w, ["--dry-run"]);
			expect(plan.code, plan.out).toBe(0);
			const said = plain(plan.out);
			expect(said).toContain(
				`the bridge, lighter on Saleor than ${LIVE_APP}: MAKY_SITEMAP_PREWARM=0; sitemap gate index and one shard; every shard on ${LIVE_APP} once customers are back on it`,
			);
			inOrder(
				said.split("\n"),
				/run the gate on it, of the sitemap the index and one shard$/,
				/set canonical-only +<- customers move back; the bridge stands by$/,
				/read every sitemap shard and the floor of \d+ URLs on maky-storefront +<- the commit point$/,
				/stop the bridge, remove /,
			);
			const old = await deployUnderLoad(w, ["--dry-run"], { LIVE_FULL_SITEMAP: "behind-bridge" });
			expect(old.code, old.out).toBe(0);
			inOrder(
				plain(old.out).split("\n"),
				/run the whole gate on it, every sitemap shard included +<- the commit point$/,
				/set canonical-only +<- customers move back$/,
			);

			const before = liveTree(w);
			for (const [name, value] of [
				["BRIDGE_SALEOR_MAX_CONCURRENT", "0"],
				["BRIDGE_SALEOR_MAX_CONCURRENT", "three"],
				["BRIDGE_SITEMAP_PREWARM", "off"],
				["BRIDGE_SITEMAP_GATE", "none"],
				["LIVE_FULL_SITEMAP", "later"],
			] as const) {
				const run = await deployUnderLoad(w, ["-m", "x"], { [name]: value });
				expect(run.code, run.out).toBe(1);
				expect(plain(run.out)).toContain(`${name} must be`);
				expect(count(run.lines, /^pnpm build /)).toBe(0);
				expectLiveSiteUntouched(w, before, run);
			}
		},
		SLOW,
	);
});

describe("deploy-production.sh, bridge: what the new process must show before customers are sent to it", () => {
	it(
		"reads the category list back from the bridge before moving customers, and from the live process after the swap",
		async () => {
			const w = await bridgeWorld();
			withLiveCategories(w);
			w.setCtl("next-behavior", "categories=yes\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			const onBridge = run.out.indexOf("the bridge: [live-categories] floor=30 live=0 refused=0 loaded=yes");
			expect(onBridge, run.out).toBeGreaterThan(-1);
			expect(run.out.indexOf("customers → bridge")).toBeGreaterThan(onBridge);
			expect(run.out).toContain("maky-storefront: [live-categories] floor=30 live=0 refused=0 loaded=yes");
			expect(run.out).toContain("POST_DEPLOY_FAILED: none");
			expect(run.customers.failures).toEqual([]);
		},
		SLOW,
	);

	it(
		"asks for nothing from a build that does not read categories from Saleor",
		async () => {
			const w = await bridgeWorld();
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("the bridge: this build does not read categories from Saleor");
			expect(run.out).toContain("maky-storefront: this build does not read categories from Saleor");
		},
		SLOW,
	);

	it(
		"does not send customers to a bridge that could not read the category list from Saleor",
		async () => {
			const w = await bridgeWorld();
			withLiveCategories(w);
			const before = liveTree(w);
			w.setCtl("next-behavior", "categories=no\n");
			const run = await deployUnderLoad(w, ["-m", "x"], { CATEGORIES_WAIT_S: "4" });

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("could not read the category list from Saleor within 4s");
			expect(run.out).toContain("customers were not sent to it");
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
			expect(upstreamState(w)).toBe("canonical-only");
		},
		SLOW,
	);

	it(
		"accepts a bridge whose first read failed once Saleor has answered again",
		async () => {
			const w = await bridgeWorld();
			withLiveCategories(w);
			// The retry the server runs on a market request, 1.5 s after it started, is what the check waits for.
			w.setCtl("next-behavior", "categories=no\ncategoriesrecoverms=1500\n");
			const run = await deployUnderLoad(w, ["-m", "x"], { CATEGORIES_WAIT_S: "20" });

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("loaded=no, then Saleor answered again — the list was read");
			expect(run.customers.failures).toEqual([]);
		},
		SLOW,
	);

	it(
		"does not send customers to a bridge with no Saleor endpoint, which is the .env it did not get",
		async () => {
			const w = await bridgeWorld();
			withLiveCategories(w);
			const before = liveTree(w);
			w.setCtl("next-behavior", "categories=noendpoint\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("NEXT_PUBLIC_SALEOR_API_URL is missing from its environment (.env)");
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"goes on, and says so, when Saleor holds categories that are not routed at the root",
		async () => {
			const w = await bridgeWorld();
			withLiveCategories(w);
			w.setCtl("next-behavior", "categories=refused\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("refused=2 — that many categories Saleor holds are not routed at the root");
		},
		SLOW,
	);

	it(
		"does not take what an earlier bridge left in PM2's own log for this bridge's boot line",
		async () => {
			const w = await bridgeWorld();
			withLiveCategories(w);
			const before = liveTree(w);
			mkdirSync(join(w.root, "pm2logs"), { recursive: true });
			writeFileSync(
				join(w.root, "pm2logs/maky-storefront-bridge-out.log"),
				"[live-categories] floor=30 live=0 refused=0 loaded=yes\n",
			);
			w.setCtl("next-behavior", "categories=noendpoint\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("NEXT_PUBLIC_SALEOR_API_URL is missing");
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"compares nothing while the release manifest is off in both processes, which is how production runs today",
		async () => {
			const w = await bridgeWorld();
			liveServes(w, catalogStatus(null, { follows: false }));
			w.setCtl("catalog-status.json", catalogStatus(null, { follows: false }));
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("catalogue release: the release manifest is off in both");
		},
		SLOW,
	);

	it(
		"says nothing can be compared when the live process serves no catalogue status",
		async () => {
			const w = await bridgeWorld();
			w.setCtl("catalog-status.json", catalogStatus(2));
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain(
				"maky-storefront serves no /api/catalog/status — nothing to compare the bridge with",
			);
		},
		SLOW,
	);

	it(
		"holds customers back until the bridge serves the catalogue release the live process serves",
		async () => {
			const w = await bridgeWorld();
			// Live is on release 2 (market and fitment). The bridge boots on release 1 and takes release 2 five seconds later.
			liveServes(w, catalogStatus(2));
			w.setCtl("catalog-status.json", catalogStatus(2));
			w.setCtl("catalog-status-lag.json", catalogStatus(1));
			w.setCtl("catalog-status-later.json", catalogStatus(2));
			w.setCtl("next-behavior", "statuslagin=build\nstatusafterms=5000\n");
			const run = await deployUnderLoad(w, ["-m", "x"], { CATALOG_PARITY_POLL_S: "1" });

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain(
				"catalogue release: what maky-storefront took from the manifest (1 market target(s) and the fitment dataset) the bridge serves too",
			);
			const events = w.events().slice(run.mark);
			const bridgeStarted = events.find((event) => PM2_START_BRIDGE.test(event.text))!.t;
			const movedToBridge = events.find((event) => NGINX_RELOAD.test(event.text))!.t;
			expect(
				movedToBridge - bridgeStarted,
				"customers were sent to the bridge only once it served the release",
			).toBeGreaterThanOrEqual(5);
			expect(run.customers.failures).toEqual([]);
		},
		SLOW,
	);

	it(
		"does not send customers to a bridge that never takes the release the live process serves",
		async () => {
			const w = await bridgeWorld();
			liveServes(w, catalogStatus(2));
			const before = liveTree(w);
			w.setCtl("catalog-status.json", catalogStatus(2));
			w.setCtl("catalog-status-lag.json", catalogStatus(1));
			w.setCtl("next-behavior", "statuslagin=build\n");
			const run = await deployUnderLoad(w, ["-m", "x"], {
				CATALOG_PARITY_WAIT_S: "3",
				CATALOG_PARITY_POLL_S: "1",
			});

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("sk-SK: the bridge serves release 1, maky-storefront serves release 2");
			expect(run.out).toContain("customers were not sent to it");
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"does not send customers to a bridge that is behind on the fitment dataset alone",
		async () => {
			const w = await bridgeWorld();
			liveServes(w, catalogStatus(2, { fitment: 3 }));
			const before = liveTree(w);
			w.setCtl("catalog-status.json", catalogStatus(2, { fitment: 2 }));
			const run = await deployUnderLoad(w, ["-m", "x"], {
				CATALOG_PARITY_WAIT_S: "2",
				CATALOG_PARITY_POLL_S: "1",
			});

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("fitment: the bridge serves release 2, maky-storefront serves release 3");
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"fails at once, without waiting for it, when the bridge does not follow the release manifest at all",
		async () => {
			const w = await bridgeWorld();
			liveServes(w, catalogStatus(2));
			const before = liveTree(w);
			w.setCtl("catalog-status.json", catalogStatus(2, { follows: false }));
			const startedAt = Date.now();
			const run = await deployUnderLoad(w, ["-m", "x"], { CATALOG_PARITY_WAIT_S: "60" });

			expect(run.code, run.out).toBe(1);
			// Waiting does not give a process the setting it lacks: the whole deploy is a few seconds, not the minute on offer.
			expect(Date.now() - startedAt).toBeLessThan(30_000);
			expect(run.out).toContain(
				"maky-storefront follows the release manifest and the bridge does not: MAKY_RELEASE_MANIFEST_URL is not in its environment (.env)",
			);
			expect(run.out).not.toContain("had 60s to take it");
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"goes on and says so when the live process on the new build is behind the bridge after the swap",
		async () => {
			const w = await bridgeWorld();
			liveServes(w, catalogStatus(2));
			w.setCtl("catalog-status.json", catalogStatus(2));
			w.setCtl("catalog-status-lag.json", catalogStatus(1));
			// The bridge answers with release 2; the live process, once the build is moved into the live directory, with release 1.
			w.setCtl("next-behavior", "statuslagin=app\n");
			const run = await deployUnderLoad(w, ["-m", "x"], {
				CATALOG_PARITY_WAIT_S: "3",
				CATALOG_PARITY_POLL_S: "1",
			});

			// This can only delay and warn: the build passed its gate and customers go back to it.
			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain(
				"sk-SK: maky-storefront on the new build serves release 1, the bridge serves release 2",
			);
			expect(run.out).toContain("maky-storefront on the new build gets customers back anyway");
			expect(liveBuildId(w)).not.toBe("old-build");
			expect(upstreamState(w)).toBe("canonical-only");
			expect(w.pm2(BRIDGE_APP)).toBe("absent");
			expect(count(run.lines, NGINX_RELOAD)).toBe(2);
			expect(run.customers.failures).toEqual([]);
		},
		SLOW,
	);

	it(
		"holds a rehearsal to the same two checks, and still switches nothing",
		async () => {
			const w = await bridgeWorld();
			withLiveCategories(w);
			const before = liveTree(w);
			w.setCtl("next-behavior", "categories=no\n");
			const noCategories = await deployUnderLoad(w, ["--rehearse"], { CATEGORIES_WAIT_S: "4" });
			expect(noCategories.code, noCategories.out).toBe(1);
			expect(noCategories.out).toContain(
				"the bridge did not read the category list from Saleor — nothing was switched",
			);
			expectLiveSiteUntouched(w, before, noCategories);

			liveServes(w, catalogStatus(2));
			const beforeLag = liveTree(w);
			w.setCtl("next-behavior", "categories=yes\nstatuslagin=build\n");
			w.setCtl("catalog-status.json", catalogStatus(2));
			w.setCtl("catalog-status-lag.json", catalogStatus(1));
			const lagging = await deployUnderLoad(w, ["--rehearse"], {
				CATALOG_PARITY_WAIT_S: "3",
				CATALOG_PARITY_POLL_S: "1",
			});
			expect(lagging.code, lagging.out).toBe(1);
			expect(lagging.out).toContain(
				"does not serve the catalogue release maky-storefront serves — nothing was switched",
			);
			expect(count(lagging.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, beforeLag, lagging);
		},
		SLOW,
	);
});

describe("deploy-production.sh, the generated GraphQL types", () => {
	it(
		"generates those of the commit before the preflight tests, on a dry run too: a commit with a new document passes them",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			seedStaleTypes(w);
			const run = await deployUnderLoad(w, ["--dry-run"]);

			expect(run.code, run.out).toBe(0);
			const generated = run.lines.findIndex((line) => line === `pnpm generate:all in ${w.app}`);
			const tested = run.lines.findIndex((line) => line === `pnpm vitest in ${w.app}`);
			expect(generated, run.lines.join("\n")).toBeGreaterThanOrEqual(0);
			expect(tested, "the tests run after the types were generated").toBeGreaterThan(generated);
			expect(typesIn(w)).toEqual([`generated for ${head(w)}\n`, `generated for ${head(w)}\n`]);
			expect(gitStatus(w), "generated types are ignored build output").toBe("");
			expect(run.out).toContain("GraphQL types of this commit generated");
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"does not deploy when they cannot be generated, and runs no test against the old ones",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			seedStaleTypes(w);
			w.setCtl("generate-fail");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("the GraphQL types of this commit could not be generated");
			expect(run.out, "the last lines of the codegen are shown").toContain("Saleor refused a document");
			expect(count(run.lines, /^pnpm vitest /)).toBe(0);
			expect(count(run.lines, /^pnpm build /)).toBe(0);
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"hands the build's own to the live checkout after the commit point, and leaves the checkout clean for git",
		async () => {
			const w = await bridgeWorld();
			seedStaleTypes(w);
			w.setCtl("build-generates-types");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			const generated = `generated by ${liveBuildId(w)}\n`;
			expect(typesIn(w)).toEqual([generated, generated]);
			expect(gitStatus(w), "the next preflight demands a clean tree").toBe("");
			expect(run.out).toContain("the GraphQL types this build generated are now in");
		},
		SLOW,
	);

	it(
		"does the same after a restart",
		async () => {
			const w = await plainWorld();
			seedStaleTypes(w);
			w.setCtl("build-generates-types");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			const generated = `generated by ${liveBuildId(w)}\n`;
			expect(typesIn(w)).toEqual([generated, generated]);
			expect(gitStatus(w)).toBe("");
		},
		SLOW,
	);

	it(
		"hands nothing over when the deploy is rolled back: the checkout keeps the types its preflight generated",
		async () => {
			const w = await bridgeWorld();
			seedStaleTypes(w);
			w.setCtl("build-generates-types");
			w.setCtl("next-behavior", "css404in=app\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(typesIn(w)).toEqual([`generated for ${head(w)}\n`, `generated for ${head(w)}\n`]);
			expect(run.out).not.toContain("the GraphQL types this build generated are now in");
		},
		SLOW,
	);

	it(
		"says there was nothing to hand over when the build generates none",
		async () => {
			const w = await bridgeWorld();
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("this build generated no GraphQL types — nothing to hand over");
			expect(typesIn(w), "the checkout holds what the preflight generated").toEqual([
				`generated for ${head(w)}\n`,
				`generated for ${head(w)}\n`,
			]);
		},
		SLOW,
	);
});

describe("deploy-production.sh, restart: the live process's categories", () => {
	it(
		"reads them back after the restart, and names the step in exit 75 when the process has none",
		async () => {
			const w = await plainWorld();
			withLiveCategories(w);
			w.setCtl("next-behavior", "categories=noendpoint\n");
			const run = await deployUnderLoad(w, ["-m", "x"], { CATEGORIES_WAIT_S: "4" });

			expect(run.code, run.out).toBe(75);
			expect(run.out).toContain("maky-storefront: [live-categories] no Saleor endpoint is configured");
			expect(run.out).toContain("  - live categories");
			// A configuration fault does not undo a verified build.
			expect(liveBuildId(w)).not.toBe("old-build");
			expect(w.pm2(LIVE_APP)).toBe("online");
		},
		SLOW,
	);

	it(
		"passes when the restarted process has read them",
		async () => {
			const w = await plainWorld();
			withLiveCategories(w);
			w.setCtl("next-behavior", "categories=yes\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("maky-storefront: [live-categories] floor=30 live=0 refused=0 loaded=yes");
		},
		SLOW,
	);
});

describe("deploy-production.sh, restart: nginx not prepared", () => {
	it(
		"builds while the site serves, and the only gap is the swap",
		async () => {
			const w = await plainWorld();
			const buildOnly = liveBuildOnly(w);
			w.setCtl("build-sleep", "3");
			const run = await deployUnderLoad(w, ["-m", "fixture deploy"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("switching with: restart");
			expect(run.out).toContain("nginx is not prepared for a bridge");

			const [built, stopped, started] = inOrder(
				run.lines,
				/^pnpm build made /,
				PM2_STOP_LIVE,
				PM2_START_LIVE,
			);
			expect(built).toBeLessThan(stopped);
			expect(started).toBeGreaterThan(stopped);
			expect(count(run.lines, BUILD_IN_LIVE_TREE)).toBe(0);

			// Three seconds of build and not one request failed during them: every failure is after the stop.
			const stopAt = Number(w.events().slice(run.mark)[stopped]!.t) * 1000;
			const builtAt = Number(w.events().slice(run.mark)[built]!.t) * 1000;
			expect(stopAt - builtAt).toBeLessThan(10_000);
			expect(run.customers.total).toBeGreaterThan(100);
			expect(Math.min(...run.customers.failures.map((failure) => failure.at))).toBeGreaterThanOrEqual(
				stopAt - 250,
			);
			const failingFor =
				Math.max(...run.customers.failures.map((f) => f.at)) -
				Math.min(...run.customers.failures.map((f) => f.at));
			expect(failingFor, "the gap is the few seconds the server takes to boot").toBeLessThan(8_000);

			const [snapshot] = snapshots(w);
			expect(snapshot).toMatch(/^\.next\.rollback-0000000-old-build-/);
			expectSlimSnapshot(w, snapshot, buildOnly);
			expectLiveWithoutCompileCache(w);
			expect(liveBuildId(w)).not.toBe("old-build");
			expect(existsSync(w.build)).toBe(false);
			expect(run.lines).toContain(`sudo rmdir -- ${w.build}`);
			expect(w.pm2(BRIDGE_APP)).toBe("absent");
			// The optimised images went from the old build into the new one inside the gap, and the process that
			// came up indexed them.
			expectImagesCarried(w, run);
			inOrder(run.lines, PM2_STOP_LIVE, PM2_START_LIVE, IMAGE_INDEX(w.ports.canonical, "app", 1));
			const log = readFileSync(w.env.DEPLOY_LOG!, "utf8");
			expect(log).toContain("flow:     restart");
			expect(log).toMatch(/probes:   \d+ of \d+ probe requests failed/);
		},
		SLOW,
	);

	it(
		"leaves the live site alone when the build fails",
		async () => {
			const w = await plainWorld();
			const before = liveTree(w);
			w.setCtl("build-fail");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"starts the restored build with its own next.config.js, which next start reads from the checkout",
		async () => {
			const w = await bridgeWorld();
			const live = withNewConfiguration(w);
			const deployed = head(w);
			w.setCtl("next-behavior", "css404in=app\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("the configuration differs from the live build's");
			inOrder(
				plain(run.out).split("\n"),
				/restoring \.next\.rollback-/,
				/the checkout is at \w{7}, the commit of the build that is being started .*go back with: git checkout main\)/,
				/previous build is back up/,
			);
			expect(liveBuildId(w)).toBe("old-build");
			expect(await liveConfig(w)).toBe("the old configuration");
			expect(head(w)).toBe(live);
			expect(deployed).not.toBe(live);
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			expect(upstreamState(w)).toBe("canonical-only");
		},
		SLOW,
	);

	it(
		"deploys a build with fewer image widths, each retired one redirected, and brings the old widths back with the old build",
		async () => {
			const w = await bridgeWorld();
			const build = withFewerWidths(w);
			w.setCtl("next-behavior", build);
			const good = await deployUnderLoad(w, ["-m", "x"]);
			expect(good.code, good.out).toBe(0);
			const checked =
				"images: 15 widths answered (7 of them asked for by these pages), an unknown one refused";
			expect(plain(good.out).split(checked), "on the bridge, and on the live process").toHaveLength(3);

			const again = await bridgeWorld();
			again.setCtl("next-behavior", `${withFewerWidths(again)}css404in=app\n`);
			const back = await deployUnderLoad(again, ["-m", "x"]);
			expect(back.code, back.out).toBe(1);
			inOrder(
				plain(back.out).split("\n"),
				/restoring \.next\.rollback-/,
				/the restored build answers its images in all 8 widths its home page asks for/,
				/previous build is back up/,
			);
			expect(upstreamState(again)).toBe("canonical-only");
			for (const width of OLD_WIDTHS) {
				const image = `${again.canonicalUrl}/_next/image?url=%2Flogo.png&w=${width}&q=75`;
				expect((await fetch(image)).status, `w=${width}`).toBe(200);
			}
		},
		SLOW * 2,
	);

	it(
		"sends nobody to a build that refuses a width: its own pages', one of an open page, or that answers any at all",
		async () => {
			for (const [behaviour, widths, message] of [
				[
					`asks=640,1200\nretired=${RETIRED}\n`,
					"64 128 256 384 1200 1920",
					"the pages ask for images in width 640",
				],
				[`asks=${NEW_WIDTHS.join(",")}\n`, NEW_WIDTHS.join(" "), "width 32 is asked for by pages open from"],
				[
					`asks=640\nretired=${RETIRED}\n`,
					`${NEW_WIDTHS.join(" ")} 100`,
					"an image in width 100, which the shop never offers, should be refused",
				],
			]) {
				const w = await bridgeWorld();
				w.commitFiles({ "next.config.js": `widths: ${widths}\n` });
				const before = liveTree(w);
				w.setCtl("next-behavior", behaviour);
				const run = await deployUnderLoad(w, ["-m", "x"]);
				expect(run.code, run.out).toBe(1);
				expect(run.out).toContain(message);
				expectLiveSiteUntouched(w, before, run);
			}
		},
		SLOW * 3,
	);

	it(
		"keeps customers on the bridge when the restored build is refused its own images",
		async () => {
			const w = await bridgeWorld();
			w.setCtl("next-behavior", `${withFewerWidths(w)}css404in=app\n`);
			const running = deployUnderLoad(w, ["-m", "x"]);
			while (w.indexOf(PM2_STOP_LIVE) < 0) await new Promise((resolve) => setTimeout(resolve, 20));
			// Somebody is working in the checkout, so the old build comes back beside the new configuration.
			writeFileSync(join(w.app, "next.config.js"), `widths: ${[...NEW_WIDTHS].reverse().join(" ")}\n`);
			const run = await running;

			expect(run.code, run.out).toBe(71);
			const out = plain(run.out);
			expect(out).toContain(
				"THE RESTORED BUILD RUNS WITHOUT ITS IMAGES: its home page asks for them in width 96",
			);
			expect(out).toContain("customers are on the bridge");
			expect(out).not.toContain("previous build is back up");
			expect(upstreamState(w)).toBe("bridge-primary");
			expect(w.pm2(BRIDGE_APP)).toBe("online");
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
		},
		SLOW,
	);

	it(
		"does not overwrite a change somebody made in the checkout meanwhile: the old build starts and the message says so",
		async () => {
			const w = await plainWorld();
			withNewConfiguration(w);
			const deployed = head(w);
			w.setCtl("next-behavior", "css404in=app\n");
			const running = deployUnderLoad(w, ["-m", "x"]);
			while (w.indexOf(PM2_STOP_LIVE) < 0) await new Promise((resolve) => setTimeout(resolve, 20));
			writeFileSync(join(w.app, "next.config.js"), "somebody is working here\n");
			const run = await running;

			expect(run.code, run.out).toBe(1);
			expect(plain(run.out)).toMatch(
				/the checkout stays at \w{7} while the build being started is from \w{7}/,
			);
			expect(run.out).toContain("previous build is back up");
			expect(liveBuildId(w)).toBe("old-build");
			expect(read(join(w.app, "next.config.js"))).toBe("somebody is working here\n");
			expect(head(w)).toBe(deployed);
		},
		SLOW,
	);

	it(
		"restores the old build when the new one fails its gate",
		async () => {
			const w = await plainWorld();
			const before = liveTree(w);
			w.setCtl("next-behavior", "css404in=app\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("deploy failed before the commit point");
			expect(run.out).toContain("previous build is back up");
			expect(liveBuildId(w)).toBe("old-build");
			expect(liveTree(w)).toBe(before);
			expectOldServerFilesBack(w);
			expect(plain(run.out)).toContain("the optimised images went back into the snapshot");
			expect(read(join(w.app, ".next", OLD_IMAGE))).toBe(OLD_IMAGE_BYTES);
			expect(snapshots(w)).toEqual([]);
			expect(w.pm2(LIVE_APP)).toBe("online");
			expect(existsSync(w.build)).toBe(false);
			expect((await fetch(`${w.canonicalUrl}/sk`)).status).toBe(200);
		},
		SLOW,
	);

	it(
		"refuses --mode bridge until nginx has been prepared once",
		async () => {
			const w = await plainWorld();
			const before = liveTree(w);
			const run = await deployUnderLoad(w, ["--mode", "bridge"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("needs nginx prepared once");
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"prints the plan on a dry run and changes nothing",
		async () => {
			const w = await plainWorld();
			const before = liveTree(w);
			const run = await deployUnderLoad(w, ["--dry-run"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("Flow: restart");
			expect(run.out).toContain(`register ${LIVE_APP} afresh from a clean environment`);
			expect(run.out).toContain("leave the compile cache (cache/turbopack) out of the build");
			expect(run.out).toContain("slim the snapshot");
			expect(count(run.lines, /^pnpm build /)).toBe(0);
			expect(count(run.lines, /^pm2 (stop|start|delete|restart)/)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"rehearses without nginx being prepared at all",
		async () => {
			const w = await plainWorld();
			const before = liveTree(w);
			const run = await deployUnderLoad(w, ["--rehearse"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("rehearsal passed");
			expect(plain(run.out)).toMatch(CLEAN_ENVIRONMENT_REPORT("the bridge"));
			expect(count(run.lines, /^(nginx|systemctl) /)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
			// A rehearsal touches nothing of the live process, its record and what it holds included.
			for (const name of POLLUTION) expect(w.processEnvNames(LIVE_APP)).toContain(name);
		},
		SLOW,
	);
});

describe("deploy-production.sh, classic: the old flow stays as the fallback", () => {
	it(
		"still stops, builds in place and starts",
		async () => {
			const w = await plainWorld();
			const buildOnly = liveBuildOnly(w);
			const run = await deployUnderLoad(w, ["--classic", "-m", "fixture deploy"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("switching with: classic");
			inOrder(run.lines, PM2_STOP_LIVE, BUILD_IN_LIVE_TREE, PM2_START_LIVE);
			expect(count(run.lines, BUILD_IN_SCRATCH)).toBe(0);
			expect(existsSync(w.build)).toBe(false);
			expect(liveBuildId(w)).not.toBe("old-build");
			expect(deployMeta(w).build_id).toBe(liveBuildId(w));
			const [snapshot] = snapshots(w);
			expectSlimSnapshot(w, snapshot, buildOnly);
			expectLiveWithoutCompileCache(w);
			// The build made in place takes the optimised images over once it is finished, never before.
			expectImagesCarried(w, run);
			inOrder(run.lines, /^pnpm build made /, PM2_START_LIVE, IMAGE_INDEX(w.ports.canonical, "app", 1));
			expect(readFileSync(w.env.DEPLOY_LOG!, "utf8")).toContain("flow:     classic");
		},
		SLOW,
	);

	it(
		"still puts the old build back when the build fails",
		async () => {
			const w = await plainWorld();
			const before = liveTree(w);
			w.setCtl("build-fail");
			const run = await deployUnderLoad(w, ["--classic", "-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("previous build is back up");
			expect(liveBuildId(w)).toBe("old-build");
			expect(liveTree(w)).toBe(before);
			expectOldServerFilesBack(w);
			expect(snapshots(w)).toEqual([]);
			expect(w.pm2(LIVE_APP)).toBe("online");
		},
		SLOW,
	);
});

describe("deploy-production.sh, the disk: what a snapshot keeps and what a deploy says about it", () => {
	it(
		"keeps a snapshot it could not slim whole, leaves the new build live, and names the step in exit 75",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			// A slimming tool that fails, as one would on files it may not remove.
			const failing = join(w.root, "slim-fails.mjs");
			writeFileSync(
				failing,
				'console.error("slim-next-dir: 3 paths could not be removed"); process.exit(1);\n',
			);
			const run = await deployUnderLoad(w, ["-m", "x"], { SLIM_TOOL: failing });

			expect(run.code, run.out).toBe(75);
			expect(run.out).toContain("post-deploy step failed: snapshot slimming");
			expect(run.out).toContain("POST_DEPLOY_FAILED:");
			expect(plain(run.out)).toMatch(/snapshot slimming/);
			// The deploy itself is done and verified: the new build is live, customers are back on it, nobody saw an error.
			expect(liveBuildId(w)).not.toBe("old-build");
			expect(w.pm2(LIVE_APP)).toBe("online");
			expect(w.pm2(BRIDGE_APP)).toBe("absent");
			expect(upstreamState(w)).toBe("canonical-only");
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			// The snapshot is what was moved there, byte for byte, and the steps after the failed one still ran.
			const [snapshot] = snapshots(w);
			expect(treeSignature(join(w.rollbacks, snapshot ?? ""))).toBe(before);
			expect(existsSync(join(w.rollbacks, snapshot ?? "", OLD_RUNTIME_PAGES[0]!))).toBe(true);
			expect(readFileSync(w.env.DEPLOY_LOG!, "utf8")).toContain("flow:     bridge");
			expect(plain(run.out)).toContain("=== prune snapshots ===");
		},
		SLOW,
	);

	it(
		"slims the snapshot of the deploy before it, so the box never holds two of them at full weight",
		async () => {
			const w = await plainWorld();
			const first = await deployUnderLoad(w, ["-m", "first"]);
			expect(first.code, first.out).toBe(0);
			// What a server leaves in the build it serves: a page it rendered for a market the build never made.
			const runtimePage = join(w.app, ".next/server/app/pl-pln/produkt-7.html");
			mkdirSync(dirname(runtimePage), { recursive: true });
			writeFileSync(runtimePage, "<html>rendered at run time</html>");
			const buildPage = join(w.app, ".next/server/app/sk-eur.html");
			const buildBytes = read(buildPage);

			w.commitFiles({ "src/second.txt": "a second deploy\n" });
			const second = await deployUnderLoad(w, ["-m", "second"]);

			expect(second.code, second.out).toBe(0);
			// KEEP_SNAPSHOTS is 2: both are there. The newer one was slimmed when it was made; the older one was already.
			const names = snapshots(w);
			expect(names).toHaveLength(2);
			for (const name of names) {
				expect(existsSync(join(w.rollbacks, name, "server/app/pl-pln")), name).toBe(false);
				expect(existsSync(join(w.rollbacks, name, "server/app/cz-czk")), name).toBe(false);
				expect(existsSync(join(w.rollbacks, name, "cache/turbopack")), name).toBe(false);
			}
			const newest = names.find((name) => !name.includes("old-build")) ?? "";
			expect(read(join(w.rollbacks, newest, "server/app/sk-eur.html"))).toBe(buildBytes);
		},
		SLOW,
	);

	it(
		"warns when the disk is getting low and deploys anyway, and says nothing when it is not",
		async () => {
			const w = await plainWorld();
			const low = await w.run(["--dry-run"], { WARN_FREE_DISK_MB: "999999999" });
			const roomy = await w.run(["--dry-run"], { WARN_FREE_DISK_MB: "1" });

			expect(low.code, low.out).toBe(0);
			expect(plain(low.out)).toMatch(/warn: only \d+ MB of disk free \(the deploy warns below 999999999\)/);
			expect(plain(low.out)).toContain("CLAUDE.md §13.3.1");
			expect(plain(low.out)).toContain("dry run");
			expect(roomy.code, roomy.out).toBe(0);
			expect(plain(roomy.out)).not.toMatch(/MB of disk free \(the deploy warns below/);
		},
		SLOW,
	);

	it(
		"still refuses a disk below the floor, as before",
		async () => {
			const w = await plainWorld();
			const before = liveTree(w);
			const run = await deployUnderLoad(w, ["-m", "x"], { MIN_FREE_DISK_MB: "999999999" });

			expect(run.code, run.out).toBe(1);
			expect(plain(run.out)).toMatch(/only \d+ MB of disk free, need 999999999/);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"does not start when the tool that slims the snapshot is missing",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			const run = await deployUnderLoad(w, ["-m", "x"], { SLIM_TOOL: join(w.root, "no-such-tool.mjs") });

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("the snapshot of this deploy could not be slimmed");
			expect(count(run.lines, /^pnpm build /)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"writes the size of the snapshot and the free disk into the deployment log",
		async () => {
			const w = await plainWorld();
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			const log = readFileSync(w.env.DEPLOY_LOG!, "utf8");
			expect(log).toMatch(/^snapshot: \.next\.rollback-\S+ \(\d+ MB\)$/m);
			expect(log).toMatch(/^disk: +\d+ MB free$/m);
		},
		SLOW,
	);
});

describe("deploy-production.sh, the optimised images: carried from the displaced build into the new one", () => {
	it(
		"waits for the live process to index them before it asks for the home photo or sends customers back",
		async () => {
			const w = await bridgeWorld();
			w.setCtl("hero");
			// Four seconds for each image it finds: longer than the home photo's warm-up is willing to wait.
			w.setCtl("image-index", "4000\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			expectImagesCarried(w, run);
			expect(plain(run.out)).toMatch(
				/maky-storefront answered an image after [4-9]s: its index of them is built/,
			);
			// So the gate's own two requests for the home photo found the index built: both were asked and none gave up.
			expect(readFileSync(join(w.root, "hero.log"), "utf8").trim().split("\n")).toEqual(
				[w.ports.bridge, w.ports.canonical].flatMap((port) => [`${port} 1200`, `${port} 1920`]),
			);
			expect(plain(run.out)).not.toContain("unavailable");
			expect(plain(run.out)).not.toContain("optional hero image warm-up skipped");
			inOrder(
				run.lines,
				NGINX_RELOAD, // customers to the bridge
				PM2_START_LIVE,
				IMAGE_INDEX(w.ports.canonical, "app", 1),
				NGINX_RELOAD, // customers back
				PM2_DELETE_BRIDGE,
			);
		},
		SLOW,
	);

	it(
		"waits no longer than it is told for a process that answers no image, says so, and deploys",
		async () => {
			const w = await bridgeWorld();
			w.setCtl("image-index", "never\n");
			const run = await deployUnderLoad(w, ["-m", "x"], { IMAGE_INDEX_WAIT_S: "2" });

			expect(run.code, run.out).toBe(0);
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			expect(plain(run.out)).toMatch(
				/warn: maky-storefront did not answer \/_next\/image\?url=%2Ffavicon-32x32\.png&w=64&q=75 within [2-4]s \(HTTP 000\)/,
			);
			expect(run.out).toContain("POST_DEPLOY_FAILED: none");
			expect(liveBuildId(w)).not.toBe("old-build");
			expect(read(join(w.app, ".next", OLD_IMAGE))).toBe(OLD_IMAGE_BYTES);
			expect(upstreamState(w)).toBe("canonical-only");
			expect(readFileSync(w.env.DEPLOY_LOG!, "utf8")).toMatch(
				/^images: {3}carried over: 1 images, \d+ MB; maky-storefront did not answer an image within [2-4]s \(HTTP 000\)$/m,
			);
		},
		SLOW,
	);

	it(
		"leaves them with the snapshot when another Next made them, and the new process starts without",
		async () => {
			const w = await plainWorld();
			const buildOnly = liveBuildOnly(w);
			w.setCtl("build-next-version", "17.0.0\n");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(plain(run.out)).toContain(
				"the optimised images stay with the snapshot: Next 16.0.0-fixture made them and this build is Next 17.0.0",
			);
			expect(existsSync(join(w.app, ".next/cache/images")), "nothing was moved into the new build").toBe(
				false,
			);
			// The first image the gate asks for finds an empty cache: nothing was there to wait for.
			expect(run.lines.filter((line) => /^image index built/.test(line))).toEqual([
				expect.stringMatching(IMAGE_INDEX(w.ports.canonical, "app", 0)),
			]);
			expect(plain(run.out)).not.toContain("=== image cache ===");
			// What stayed with the snapshot is slimmed out of it after the commit point, as it always was.
			const [snapshot] = snapshots(w);
			expectSlimSnapshot(w, snapshot, buildOnly);
			expect(readFileSync(w.env.DEPLOY_LOG!, "utf8")).toContain(
				"images:   not carried over (made by Next 16.0.0-fixture, this build is Next 17.0.0)",
			);
		},
		SLOW,
	);

	it(
		"starts without them for one run when asked to, and says so in the plan and in the log",
		async () => {
			const w = await plainWorld();
			const buildOnly = liveBuildOnly(w);
			const plan = await w.run(["--dry-run"], { CARRY_IMAGE_CACHE: "0" });
			expect(plan.code, plan.out).toBe(0);
			expect(plan.out).toContain(
				`leave the optimised images with the snapshot (CARRY_IMAGE_CACHE=0): ${LIVE_APP} starts without them`,
			);
			expect(plan.out).not.toContain("move the optimised images");

			const run = await deployUnderLoad(w, ["-m", "x"], { CARRY_IMAGE_CACHE: "0" });

			expect(run.code, run.out).toBe(0);
			expect(plain(run.out)).toContain("the optimised images stay with the snapshot (CARRY_IMAGE_CACHE=0)");
			expect(existsSync(join(w.app, ".next/cache/images"))).toBe(false);
			expect(run.lines.filter((line) => /^image index built/.test(line))).toEqual([
				expect.stringMatching(IMAGE_INDEX(w.ports.canonical, "app", 0)),
			]);
			const [snapshot] = snapshots(w);
			expectSlimSnapshot(w, snapshot, buildOnly);
			expect(readFileSync(w.env.DEPLOY_LOG!, "utf8")).toContain(
				"images:   not carried over (CARRY_IMAGE_CACHE=0)",
			);
		},
		SLOW,
	);

	it(
		"starts without them when there are more than a new process should read at its start",
		async () => {
			const w = await bridgeWorld();
			const buildOnly = liveBuildOnly(w);
			for (const key of ["key2", "key3"])
				mkdirSync(join(w.app, ".next/cache/images", key), { recursive: true });
			const plan = await w.run(["--dry-run"], { IMAGE_CARRY_MAX: "2" });
			expect(plan.code, plan.out).toBe(0);
			expect(plan.out).toContain("(3 of them now, more than IMAGE_CARRY_MAX=2)");

			const run = await deployUnderLoad(w, ["-m", "x"], { IMAGE_CARRY_MAX: "2" });

			expect(run.code, run.out).toBe(0);
			expect(plain(run.out)).toContain("the optimised images stay with the snapshot: 3 of them");
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			// The gate has the live process make the home photo, so the directory is there, without the old images.
			expect(existsSync(join(w.app, ".next", OLD_IMAGE))).toBe(false);
			expect(plain(run.out)).not.toContain("=== image cache ===");
			expectSlimSnapshot(w, snapshots(w)[0], buildOnly);
			expect(readFileSync(w.env.DEPLOY_LOG!, "utf8")).toContain(
				"images:   not carried over (3 images, more than IMAGE_CARRY_MAX=2)",
			);
		},
		SLOW,
	);

	it(
		"refuses a setting that would not do what it says, before anything starts",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			const many = await deployUnderLoad(w, ["-m", "x"], { IMAGE_CARRY_MAX: "many" });
			expect(many.code, many.out).toBe(1);
			expect(many.out).toContain("IMAGE_CARRY_MAX must be a whole number of images, 1 or more");
			expectLiveSiteUntouched(w, before, many);

			const carry = await deployUnderLoad(w, ["-m", "x"], { CARRY_IMAGE_CACHE: "yes" });
			expect(carry.code, carry.out).toBe(1);
			expect(carry.out).toContain("CARRY_IMAGE_CACHE must be 1");
			expectLiveSiteUntouched(w, before, carry);

			const wait = await deployUnderLoad(w, ["-m", "x"], { IMAGE_INDEX_WAIT_S: "0" });
			expect(wait.code, wait.out).toBe(1);
			expect(wait.out).toContain("IMAGE_INDEX_WAIT_S must be a whole number of seconds, 1 or more");
			expect(count(wait.lines, /^pnpm build /)).toBe(0);
			expectLiveSiteUntouched(w, before, wait);

			const probe = await deployUnderLoad(w, ["-m", "x"], { IMAGE_INDEX_PROBE: "https://example.com/a.png" });
			expect(probe.code, probe.out).toBe(1);
			expect(probe.out).toContain("IMAGE_INDEX_PROBE must be a /_next/image request of this server");
			expectLiveSiteUntouched(w, before, probe);
		},
		SLOW,
	);
});

describe("deploy-production.sh, the environment a process is registered with", () => {
	it(
		"registers the live process afresh in the restart flow too, and says what it was started with",
		async () => {
			const w = await plainWorld();
			for (const name of POLLUTION) expect(w.processEnvNames(LIVE_APP)).toContain(name);
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("switching with: restart");
			inOrder(run.lines, PM2_STOP_LIVE, PM2_DELETE_LIVE, PM2_START_LIVE);
			expect(run.lines.find((line) => PM2_START_LIVE.test(line))).toMatch(/\[secret-visible=no\]$/);
			for (const name of POLLUTION) expect(w.processEnvNames(LIVE_APP)).not.toContain(name);
			expect(plain(run.out)).toMatch(CLEAN_ENVIRONMENT_REPORT(LIVE_APP));
			for (const value of POLLUTION_VALUES) expect(run.out).not.toContain(value);
		},
		SLOW,
	);

	it(
		"registers the live process afresh in the classic flow too",
		async () => {
			const w = await plainWorld();
			const run = await deployUnderLoad(w, ["--classic", "-m", "x"]);

			expect(run.code, run.out).toBe(0);
			inOrder(run.lines, PM2_STOP_LIVE, BUILD_IN_LIVE_TREE, PM2_DELETE_LIVE, PM2_START_LIVE);
			for (const name of POLLUTION) expect(w.processEnvNames(LIVE_APP)).not.toContain(name);
			expect(plain(run.out)).toMatch(CLEAN_ENVIRONMENT_REPORT(LIVE_APP));
		},
		SLOW,
	);

	it(
		"keeps the logs of the record it replaces, so the market read-back still reads this boot's",
		async () => {
			const w = await bridgeWorld();
			// A live process whose logs are not where PM2 would put them.
			const out = join(w.root, "elsewhere-out.log");
			const err = join(w.root, "elsewhere-error.log");
			expect(pm2(w, "delete", LIVE_APP).status).toBe(0);
			expect(
				pm2(
					w,
					"start",
					"npm",
					"--name",
					LIVE_APP,
					"--cwd",
					w.app,
					"--output",
					out,
					"--error",
					err,
					"--",
					"start",
					"--",
					"-p",
					String(w.ports.canonical),
				).status,
			).toBe(0);
			await waitForHttp(`${w.canonicalUrl}/sk`);
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("POST_DEPLOY_FAILED: none");
			const registered = run.lines.find((line) => PM2_START_LIVE.test(line)) ?? "";
			expect(registered).toContain(` --output ${out} --error ${err} -- start -- `);
			// The new process wrote its boot lines to the same file, and the read-back found them there.
			expect(read(out)).toContain("[market-state]");
			expect(run.out).toContain("[market-state] live=sk");
			expect(run.out).toContain("indexable markets confirmed: sk");
		},
		SLOW,
	);

	it(
		"warns, with names only, when what a process was started with looks like a credential or hides .env",
		async () => {
			const w = await bridgeWorld();
			// Whatever PM2 itself hands over (its daemon's environment, say) lands in a process however clean the registration.
			w.setCtl(
				"pm2-leak-env",
				"CLAUDE_FAKE_DAEMON_LEAK=leaked-value\nSOME_SETTING=leaked-over-the-env-file\n",
			);
			const run = await deployUnderLoad(w, ["-m", "x"]);

			// Warn-only: the build passed its gate, and what it was started with is something to read, not a reason to throw it away.
			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("POST_DEPLOY_FAILED: none");
			// Exactly these lines, and nothing more on them: a count, names, and no value.
			const said = plain(run.out).split("\n");
			expect(said.filter((line) => line.startsWith("==> environment of"))).toEqual(
				["the bridge", LIVE_APP].map((who) =>
					expect.stringMatching(new RegExp(`^==> environment of ${who} \\(pid \\d+\\): \\d+ names$`)),
				),
			);
			expect(said.filter((line) => line.startsWith("warn: environment of"))).toEqual(
				["the bridge", LIVE_APP].flatMap((who) => [
					`warn: environment of ${who}: 1 names look like credentials and are not .env's: CLAUDE_FAKE_DAEMON_LEAK (names only; PM2 copies the environment of the shell that registers a process, CLAUDE.md §13.2.1)`,
					`warn: environment of ${who}: 1 names are defined in .env too, and the value the process was started with wins: SOME_SETTING`,
				]),
			);
			for (const value of ["leaked-value", "leaked-over-the-env-file"]) expect(run.out).not.toContain(value);
			// What it said is what is there.
			expect(w.processEnvNames(LIVE_APP)).toContain("CLAUDE_FAKE_DAEMON_LEAK");
		},
		SLOW,
	);

	it(
		"finds the live process by its directory, not by the name next-server, which maky-smtp-app has too",
		async () => {
			const w = await bridgeWorld();
			// Started after the live process, so before the new one: a finder that takes the first next-server takes this one.
			const smtp = await w.startSmtpApp();
			expect(read(`/proc/${smtp}/comm`)).toMatch(/^next-server/);
			expect(w.processEnvNames("maky-smtp-app")).toContain("SMTP_FAKE_PASSWORD");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			const reported = Number(/environment of maky-storefront \(pid (\d+)\)/.exec(run.out)?.[1]);
			expect(reported).toBe(w.pid(LIVE_APP));
			expect(reported).not.toBe(smtp);
			expect(plain(run.out)).toMatch(CLEAN_ENVIRONMENT_REPORT(LIVE_APP));
			expect(run.out).not.toContain("SMTP_FAKE_PASSWORD");
			// And the other service was not touched.
			expect(w.pm2("maky-smtp-app")).toBe("online");
			expect(w.pid("maky-smtp-app")).toBe(smtp);
			expect(run.lines.filter((line) => line.includes("maky-smtp-app"))).toEqual([]);
		},
		SLOW,
	);

	it("finds the server whose working directory it is asked for, whatever order the process table lists them in", async () => {
		const w = await plainWorld();
		const smtp = join(w.root, "smtp");
		const elsewhere = join(w.root, "elsewhere");
		for (const dir of [smtp, elsewhere]) mkdirSync(dir, { recursive: true });
		// What /proc/<pid>/comm holds of `next-server (v16.3.6)`: the first fifteen characters.
		const server = "next-server (v1";
		let tables = 0;
		const find = (processes: { pid: number; comm: string; cwd?: string }[]) => {
			const root = processTable(join(w.root, `proc-${++tables}`), processes);
			return w.call(["server_pid_in", w.app], { PROC_ROOT: root });
		};

		// maky-smtp-app, first and then last: a finder that takes the first next-server takes it in one of the two.
		expect(
			find([
				{ pid: 100, comm: server, cwd: smtp },
				{ pid: 200, comm: server, cwd: w.app },
			]),
		).toEqual({ code: 0, out: "200\n" });
		expect(
			find([
				{ pid: 100, comm: server, cwd: w.app },
				{ pid: 200, comm: server, cwd: smtp },
			]),
		).toEqual({ code: 0, out: "100\n" });
		// Several others, one of them with a pid that sorts before the live one as text (the table is read in text order).
		expect(
			find([
				{ pid: 999, comm: server, cwd: smtp },
				{ pid: 1000, comm: server, cwd: w.app },
				{ pid: 1001, comm: server, cwd: elsewhere },
			]),
		).toEqual({ code: 0, out: "1000\n" });
		// Something else that was started in the directory is not the server.
		expect(
			find([
				{ pid: 50, comm: "bash", cwd: w.app },
				{ pid: 60, comm: server, cwd: w.app },
			]),
		).toEqual({ code: 0, out: "60\n" });
		// Nothing of ours there, or a process whose directory cannot be read: not found, and nothing printed.
		expect(find([{ pid: 100, comm: server, cwd: smtp }])).toEqual({ code: 1, out: "" });
		expect(find([{ pid: 70, comm: server }])).toEqual({ code: 1, out: "" });
	});

	it("reads the names a process was started with and never a value, however the value is written", async () => {
		const w = await plainWorld();
		const records = [
			"PLAIN=1",
			"CLAUDE_FAKE_KEY=-----BEGIN FAKE KEY-----\nsecret_part_one=line-one\nsecret_part_two=line-two\n-----END FAKE KEY-----",
			"WITH_EQUALS=a=b=c",
			"EMPTY=",
			"not-a-name=1",
			"=nameless",
			"NO_VALUE_AT_ALL",
		];
		const root = processTable(join(w.root, "proc"), [
			{
				pid: 321,
				comm: "next-server (v1",
				cwd: w.app,
				environ: `${records.join("\0")}\0TRAILING=without-a-final-nul`,
			},
		]);
		const names = w.call(["process_env_names", "321"], { PROC_ROOT: root });

		expect(names.code).toBe(0);
		// A value that holds newlines (a key) is cut at the NUL that ends it, not at its lines.
		expect(names.out.split("\n").filter(Boolean)).toEqual([
			"CLAUDE_FAKE_KEY",
			"EMPTY",
			"PLAIN",
			"TRAILING",
			"WITH_EQUALS",
		]);
		for (const fragment of [
			"secret_part",
			"line-one",
			"BEGIN FAKE KEY",
			"a=b=c",
			"without-a-final-nul",
			"nameless",
		]) {
			expect(names.out).not.toContain(fragment);
		}
		// A process that cannot be read gives no names and a failing status, which the report words as "cannot be read".
		expect(w.call(["process_env_names", "999"], { PROC_ROOT: root }).code).toBe(1);
	});

	it(
		"warns before the build about names the shell exports and .env defines, and prints no value",
		async () => {
			const w = await plainWorld();
			const run = await w.run(["--dry-run"], {
				SOME_SETTING: "value-from-the-shell",
				NEXT_PUBLIC_FIXTURE_FLAG: "other-value-from-the-shell",
			});

			expect(run.code, run.out).toBe(0);
			expect(plain(run.out)).toContain(
				`warn: this shell exports 2 names that ${w.app}/.env defines too, and the shell's value wins over .env in the build: NEXT_PUBLIC_FIXTURE_FLAG SOME_SETTING`,
			);
			expect(run.out).not.toContain("value-from-the-shell");

			const quiet = await w.run(["--dry-run"]);
			expect(quiet.code, quiet.out).toBe(0);
			expect(quiet.out).not.toContain("names that");
		},
		SLOW,
	);

	it(
		"falls back to the record PM2 holds when PM2 will not delete it, and the old build is back",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			w.setCtl(`pm2-fail-delete-${LIVE_APP}`);
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain(`pm2 could not delete the old record of ${LIVE_APP}`);
			expect(run.out).toContain("previous build is back up");
			expect(run.customers.failures, JSON.stringify(run.customers.failures)).toEqual([]);
			expect(liveBuildId(w)).toBe("old-build");
			expect(liveTree(w)).toBe(before);
			expect(w.pm2(LIVE_APP)).toBe("online");
			expect(w.pm2(BRIDGE_APP)).toBe("absent");
			expect(upstreamState(w)).toBe("canonical-only");
			// The fallback is the record it already had: a live process whose environment is not clean is better than none.
			expect(w.processEnvNames(LIVE_APP)).toContain("CLAUDE_FAKE_SECRET");
		},
		SLOW,
	);
});

describe("deploy-production.sh, refusals before anything changes", () => {
	it(
		"does not deploy while the test suite fails",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			w.setCtl("tests-fail");
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("the test suite fails");
			expect(count(run.lines, /^pnpm build /)).toBe(0);
			expect(count(run.lines, NGINX_RELOAD)).toBe(0);
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it(
		"does not deploy when the bridge port is taken by something else",
		async () => {
			const w = await bridgeWorld();
			const before = liveTree(w);
			const squatter = createServer();
			await new Promise<void>((resolve) => squatter.listen(w.ports.bridge, "127.0.0.1", resolve));
			try {
				const run = await deployUnderLoad(w, ["-m", "x"]);
				expect(run.code, run.out).toBe(1);
				expect(run.out).toContain(`port ${w.ports.bridge} is in use`);
				expect(count(run.lines, /^pnpm build /)).toBe(0);
				expectLiveSiteUntouched(w, before, run);
			} finally {
				await new Promise((resolve) => squatter.close(resolve));
			}
		},
		SLOW,
	);

	it(
		"will not build over a directory that is not its own scratch tree, and clears one that is",
		async () => {
			const w = await plainWorld();
			const before = liveTree(w);
			mkdirSync(w.build);
			writeFileSync(join(w.build, "somebody-elses-file"), "keep me\n");

			const refused = await deployUnderLoad(w, ["-m", "x"]);
			expect(refused.code, refused.out).toBe(1);
			expect(refused.out).toContain("is not a scratch tree of this script");
			expect(readFileSync(join(w.build, "somebody-elses-file"), "utf8")).toBe("keep me\n");
			expect(liveTree(w)).toBe(before);
			expect(count(refused.lines, /^pnpm build /)).toBe(0);
			expect(
				count(refused.lines, /^sudo rm(dir)? /),
				"a directory that is not its own is never removed",
			).toBe(0);

			// A tree this script left behind (it carries the marker) is cleared and the deploy goes on.
			writeFileSync(join(w.build, ".maky-scratch"), "");
			const cleared = await deployUnderLoad(w, ["-m", "x"]);
			expect(cleared.code, cleared.out).toBe(0);
			expect(cleared.out).toContain("removing a scratch tree left by an earlier run");
			expect(existsSync(join(w.build, "somebody-elses-file"))).toBe(false);
			// Once for the leftover, once when this run was done with its own: /opt is root's, so the directory itself goes with sudo.
			expect(cleared.lines.filter((line) => line === `sudo rmdir -- ${w.build}`)).toHaveLength(2);
			expect(count(cleared.lines, /^sudo rm -rf? /)).toBe(0);
		},
		SLOW,
	);

	it(
		"clears an empty directory where the scratch tree goes, as a plain rm -rf by the deploy user leaves it",
		async () => {
			const w = await plainWorld();
			mkdirSync(w.build);
			const run = await deployUnderLoad(w, ["-m", "x"]);

			expect(run.code, run.out).toBe(0);
			expect(run.out).toContain("removing an empty");
			expect(existsSync(w.build)).toBe(false);
		},
		SLOW,
	);

	it(
		"will not use a scratch directory inside the live one",
		async () => {
			const w = await plainWorld();
			const before = liveTree(w);
			const run = await deployUnderLoad(w, ["-m", "x"], { BUILD_DIR: join(w.app, "scratch") });

			expect(run.code, run.out).toBe(1);
			expect(run.out).toContain("is inside APP_DIR");
			expectLiveSiteUntouched(w, before, run);
		},
		SLOW,
	);

	it("explains itself", async () => {
		const w = await plainWorld();
		const help = await w.run(["--help"]);

		expect(help.code, help.out).toBe(0);
		expect(help.out).toContain("Exit codes");
		expect(help.out).toContain("--rehearse");
		expect(help.out).not.toContain("set -euo pipefail");
		const unknown = await w.run(["--mode", "sideways"]);
		expect(unknown.code).toBe(1);
		expect(unknown.out).toContain("unknown mode 'sideways'");
	});
});
