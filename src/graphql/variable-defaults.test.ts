import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Two headers that the code generator accepts and Saleor 3.23.31 answers with HTTP 400:
 *
 * - `$languageCode: LanguageCodeEnum! = SK`, always: "is required and will not use the default value",
 * - `$languageCode: LanguageCodeEnum = SK`, whenever the caller leaves the variable out: "provided the
 *   variable "$languageCode" which was not provided". `translation(languageCode:)` needs a value and
 *   Saleor does not fill in the default.
 *
 * The order detail sent the first one until 2026-12-23 and told every customer that orders cannot be loaded.
 */
const files = ["src/graphql", "src/checkout/graphql"].flatMap((dir) =>
	readdirSync(dir)
		.filter((name) => name.endsWith(".graphql"))
		.map((name) => join(dir, name)),
);

describe("GraphQL operations", () => {
	it.each(files)("%s gives no default to a required variable or to a language", (file) => {
		const source = readFileSync(file, "utf8").replace(/#.*$/gm, "");
		expect(source).not.toMatch(/\$\w+\s*:\s*[^\s,)=]+!\s*=/);
		expect(source).not.toMatch(/\$\w+\s*:\s*LanguageCodeEnum\s*=/);
	});
});
