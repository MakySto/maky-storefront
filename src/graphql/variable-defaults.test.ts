import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `$languageCode: LanguageCodeEnum! = SK` is legal in current GraphQL and passes the code generator.
 * Saleor's server refuses the whole operation: "is required and will not use the default value". The
 * order detail sent exactly that from 2026-11-03 on, and answered every customer with "orders cannot
 * be loaded" without a single failing test.
 */
const files = ["src/graphql", "src/checkout/graphql"].flatMap((dir) =>
	readdirSync(dir)
		.filter((name) => name.endsWith(".graphql"))
		.map((name) => join(dir, name)),
);

describe("GraphQL operations", () => {
	it.each(files)("%s gives no default to a required variable", (file) => {
		expect(readFileSync(file, "utf8")).not.toMatch(/\$\w+\s*:\s*[^\s,)=]+!\s*=/);
	});
});
