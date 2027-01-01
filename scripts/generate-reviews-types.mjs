/**
 * TypeScript types of the reviews-v1 contract, generated from the vendored `schema.json` and `operations.json`.
 *
 *   node scripts/generate-reviews-types.mjs
 *
 * The output is committed and `src/lib/reviews/contract/contract.test.ts` fails when it differs from the
 * schema, so the types can never say something the contract does not. Only the keywords the contract uses
 * are known here; another one is an error.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DIRECTORY = new URL("../src/lib/reviews/contract/", import.meta.url);
const SCHEMA = new URL("reviews-v1/schema.json", DIRECTORY);
const OPERATIONS = new URL("reviews-v1/operations.json", DIRECTORY);
const OUTPUT = new URL("types.generated.ts", DIRECTORY);

const KNOWN = new Set(
	`$ref additionalProperties const description enum items maxItems maximum minItems minimum oneOf pattern
	properties required type`.split(/\s+/),
);

/** `request.mine.accept-proposal` becomes `RequestMineAcceptProposal`. */
export const typeName = (definition) =>
	definition.replace(/(?:^|[.-])([a-zA-Z0-9])/g, (_, letter) => letter.toUpperCase());

const property = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

function typeOf(schema) {
	const unknown = Object.keys(schema).find((keyword) => !KNOWN.has(keyword));
	if (unknown) throw new Error(`The contract uses "${unknown}", which this generator does not know`);
	if (schema.$ref) return typeName(schema.$ref.replace("#/$defs/", ""));
	if (schema.oneOf) return schema.oneOf.map(typeOf).join(" | ");
	if ("const" in schema) return JSON.stringify(schema.const);
	if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
	switch (schema.type) {
		case "string":
		case "boolean":
		case "null":
			return schema.type;
		case "integer":
		case "number":
			return "number";
		case "array":
			return `ReadonlyArray<${schema.items ? typeOf(schema.items) : "unknown"}>`;
		case "object": {
			if (!schema.properties) return `Readonly<Record<string, ${typeOf(schema.additionalProperties)}>>`;
			const required = new Set(schema.required ?? []);
			const members = Object.entries(schema.properties).map(
				([name, each]) => `readonly ${property(name)}${required.has(name) ? "" : "?"}: ${typeOf(each)};`,
			);
			return `{ ${members.join(" ")} }`;
		}
		default:
			throw new Error(`No type for ${JSON.stringify(schema)}`);
	}
}

export function generateReviewsTypes(schema, operations) {
	const definitions = Object.entries(schema.$defs).map(([name, each]) => {
		const comment = each.description ? `/** ${each.description} */\n` : "";
		return `${comment}export type ${typeName(name)} = ${typeOf(each)};`;
	});
	const signed = Object.entries(operations.signed).map(
		([name, { request, response }]) =>
			`readonly ${property(name)}: { readonly request: ${typeName(request)}; readonly response: ${typeName(
				response,
			)} };`,
	);
	const codes = Object.keys(operations.errors).map((code) => JSON.stringify(code));
	return [
		"// Generated from reviews-v1/{schema,operations}.json by scripts/generate-reviews-types.mjs. Do not edit.",
		"",
		definitions.join("\n\n"),
		"",
		"/** The signed operations. The key is the path after `/api/reviews/v1/`. */",
		`export type ReviewsOperations = { ${signed.join(" ")} };`,
		"",
		`export type ReviewsErrorCode = ${codes.join(" | ")};`,
		"",
	].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { format, resolveConfig } = await import("prettier");
	const path = fileURLToPath(OUTPUT);
	const read = (file) => JSON.parse(readFileSync(file, "utf8"));
	const source = generateReviewsTypes(read(SCHEMA), read(OPERATIONS));
	writeFileSync(path, await format(source, { ...(await resolveConfig(path)), filepath: path }));
	console.log(`Written ${path}`);
}
