import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The check that every document of the shop is accepted by Saleor's rules. It stands in for a request to the real
 * server: on 2026-11-03 the order detail began to send a required variable with a default value and Saleor
 * (graphql-core) answered 400 to every customer, while the code generator and graphql-js 16 found nothing wrong.
 * The answer below is the one the test server 3.23.31 gave for it.
 */
const script = path.resolve(import.meta.dirname, "../../scripts/checks/graphql-documents.mjs");
const run = (...folders: string[]) => spawnSync(process.execPath, [script, ...folders], { encoding: "utf8" });

const SALEOR_ANSWER =
	'Variable "$languageCode" of type "LanguageCodeEnum!" is required and will not use the default value. Perhaps you meant to use type "LanguageCodeEnum".';

describe("graphql-documents check", () => {
	it("accepts every document of the shop", () => {
		const result = run();
		expect(result.stderr).toBe("");
		expect(result.status).toBe(0);
	});

	it("fails with the message of Saleor for the order detail as it was sent until 2026-12-23", () => {
		const folder = mkdtempSync(path.join(tmpdir(), "gql-bad-"));
		writeFileSync(
			path.join(folder, "OrderByNumber.graphql"),
			`query OrderByNumber($first: Int, $languageCode: LanguageCodeEnum! = SK) {
	me { orders(first: $first) { edges { node { number lines { variant { translation(languageCode: $languageCode) { name } } } } } } }
}
`,
		);
		const result = run(folder);
		expect(result.status).toBe(1);
		expect(result.stderr).toContain(SALEOR_ANSWER);
	});

	it("fails for a folder that does not exist instead of passing silently", () => {
		expect(run(path.join(tmpdir(), "gql-nothing-here")).status).toBe(1);
	});
});
