import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { AbstractIntlMessages } from "next-intl";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { storefrontClientMessages } from "./storefront-client-messages";

/**
 * The market layout hands the browser a trimmed catalogue (`storefrontClientMessages`). next-intl is
 * not type-augmented, so a client component that asks for a key the trim removed still builds and
 * type-checks: the page then shows the key's name where the words should be. The test beside this one
 * compares namespace names written in `useTranslations("…")`. It cannot see a key below a namespace
 * that is kept (`useTranslations("checkout")` and then `t("payment.title")`), and it lists by hand the
 * two checkout files a market page imports.
 *
 * This one follows the imports instead: from every page and layout under `src/app/[channel]`, through
 * everything they import, marking what sits behind a `"use client"` file. Every key such a file asks
 * for by a literal must still be in the trimmed catalogue. A key built at run time cannot be read from
 * the source; for those the part written before the first `${` has to survive the trim.
 */

const root = process.cwd();
const full = JSON.parse(
	readFileSync(join(root, "src/i18n/messages/sk-SK.json"), "utf8"),
) as AbstractIntlMessages;
const sent = storefrontClientMessages(full);

type Tree = unknown;
const at = (tree: Tree, key: string): Tree =>
	key
		.split(".")
		.reduce<Tree>(
			(node, part) => (node && typeof node === "object" ? (node as Record<string, Tree>)[part] : undefined),
			tree,
		);
/** In the catalogue, and not in what the browser is sent. */
const removed = (key: string) => key !== "" && at(full, key) !== undefined && at(sent, key) === undefined;

/** The keys a source asks for that the trim removed, as readable lines. */
export function removedKeysUsed(source: string): string[] {
	const found = new Set<string>();
	const translators = source.matchAll(
		/(?:const|let)\s+(\w+)\s*=\s*useTranslations\(\s*(?:["'`]([^"'`]*)["'`])?\s*\)/g,
	);
	for (const [, name, namespace] of translators) {
		if (namespace && removed(namespace)) found.add(`namespace "${namespace}"`);
		const calls = new RegExp(
			`\\b${name}(?:\\.(?:rich|raw|has|markup))?\\(\\s*(["'\`])([^"'\`$]*)(\\$\\{)?`,
			"g",
		);
		for (const [, , literal, template] of source.matchAll(calls)) {
			const written = (namespace ? namespace + "." : "") + literal;
			if (!template) {
				if (removed(written)) found.add(`key "${written}"`);
				continue;
			}
			// `paymentLock.${state}`: the group named before the first `${` is all that can be checked.
			const group = written.slice(0, written.lastIndexOf("."));
			if (written.includes(".") && removed(group)) found.add(`group "${group}"`);
		}
	}
	return [...found];
}

const options = ts.parseJsonConfigFileContent(
	ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile).config,
	ts.sys,
	root,
).options;
const host = ts.createCompilerHost(options);
const isClientFile = (source: string) =>
	/^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/|\s)*["']use client["']/.test(source);

function importsOf(file: string, source: string): string[] {
	const within = join(root, "src");
	return ts
		.preProcessFile(source, true, true)
		.importedFiles.map(
			(imported) => ts.resolveModuleName(imported.fileName, file, options, host).resolvedModule,
		)
		.filter(
			(found): found is ts.ResolvedModuleFull =>
				Boolean(found) && !found?.isExternalLibraryImport && /\.tsx?$/.test(found?.resolvedFileName ?? ""),
		)
		.map((found) => resolve(found.resolvedFileName))
		.filter((name) => name.startsWith(within));
}

/** Every source file a market page pulls in, and whether it runs in the browser. */
function marketFiles(): Map<string, "client" | "server"> {
	const dir = join(root, "src/app/[channel]");
	const entries = readdirSync(dir, { recursive: true, encoding: "utf8" })
		.filter((name) => /(^|\/)(page|layout|template|loading|error|not-found|default)\.tsx$/.test(name))
		.map((name) => join(dir, name));
	const seen = new Map<string, "client" | "server">();
	const queue: Array<[string, boolean]> = entries.map((file) => [file, false]);
	while (queue.length > 0) {
		const [file, behindClient] = queue.pop()!;
		let source: string;
		try {
			source = readFileSync(file, "utf8");
		} catch {
			continue;
		}
		const client = behindClient || isClientFile(source);
		const before = seen.get(file);
		// A file reached again is walked again only when it has just turned out to be a client file.
		if (before === "client" || (before === "server" && !client)) continue;
		seen.set(file, client ? "client" : "server");
		for (const imported of importsOf(file, source)) queue.push([imported, client]);
	}
	return seen;
}

describe("what a client component asks for is what the market layout sends", () => {
	const files = marketFiles();
	const client = [...files].filter(([, kind]) => kind === "client").map(([file]) => file);
	const name = (file: string) => relative(root, file);

	it("walks the real import graph, not an empty one", () => {
		expect(files.size).toBeGreaterThan(400);
		expect(client.length).toBeGreaterThan(250);
		// A client file by its own directive, one only by its importer, and the two checkout files
		// the older test names by hand.
		const names = new Set(client.map(name));
		expect(names).toContain("src/ui/components/listing/listing-view-switch.tsx");
		expect(names).toContain("src/checkout/components/promo-code/promo-code-box.tsx");
		expect(names).toContain("src/checkout/components/b2b/payment-lock-recovery.tsx");
		expect(files.get(join(root, "src/app/[channel]/layout.tsx"))).toBe("server");
	});

	it("finds no client file that asks for a key the trim removed", () => {
		const problems = client.flatMap((file) =>
			removedKeysUsed(readFileSync(file, "utf8")).map((what) => `${name(file)}: ${what}`),
		);
		expect(problems).toEqual([]);
	});

	describe("the reader itself", () => {
		it("sees a removed namespace", () => {
			expect(removedKeysUsed(`const t = useTranslations("search");`)).toEqual(['namespace "search"']);
		});

		it("sees a removed key below a namespace that is kept", () => {
			const source = `const t = useTranslations("checkout"); t("promo.toggle"); t("payment.creatingOrder");`;
			expect(removedKeysUsed(source)).toEqual(['key "checkout.payment.creatingOrder"']);
		});

		it("sees a removed key asked for without a namespace, and through t.rich", () => {
			const source = `const tr = useTranslations(); tr.rich("checkout.confirmation.demoBanner", {}); tr("nav.home");`;
			expect(removedKeysUsed(source)).toEqual(['key "checkout.confirmation.demoBanner"']);
		});

		it("checks the written part of a key that is built at run time", () => {
			expect(removedKeysUsed('const t = useTranslations("checkout"); t(`shipping.${kind}`);')).toEqual([
				'group "checkout.shipping"',
			]);
			expect(removedKeysUsed('const t = useTranslations("checkout"); t(`paymentLock.${state}`);')).toEqual(
				[],
			);
		});

		it("leaves alone what is not in the catalogue at all", () => {
			expect(removedKeysUsed(`const t = useTranslations("nowhere"); t("nothing");`)).toEqual([]);
		});
	});
});
