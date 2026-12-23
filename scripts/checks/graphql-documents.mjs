/**
 * Every GraphQL document of the shop against the Saleor schema the shop runs on, with the rules Saleor's own
 * server applies (`scripts/sandbox/saleor-rules.mjs`).
 *
 *   node scripts/checks/graphql-documents.mjs                 both folders of the shop
 *   node scripts/checks/graphql-documents.mjs path/to/dir …   other folders (a deliberately wrong sample)
 *
 * Needs the schema `pnpm run generate:offline` checks out. Exits 1 when a document is refused or cannot be
 * read, 2 when there is nothing to check against. Never reaches a network.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { buildSchema, Kind, parse, Source } from "graphql";
import { validateLikeSaleor } from "../sandbox/saleor-rules.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const cache = path.join(root, "node_modules/.cache/saleor-schema");
let schemaFile;
try {
	schemaFile = readdirSync(cache).find((name) => /^schema-.*\.graphql$/.test(name));
} catch {
	// handled below
}
if (!schemaFile) {
	console.error("[graphql-documents] no schema: run `pnpm run generate:offline` first");
	process.exit(2);
}
const schema = buildSchema(readFileSync(path.join(cache, schemaFile), "utf8"), { assumeValidSDL: true });

const folders =
	process.argv.length > 2
		? process.argv.slice(2).map((each) => path.resolve(each))
		: [path.join(root, "src/graphql"), path.join(root, "src/checkout/graphql")];

let refused = 0;
let operations = 0;
for (const folder of folders) {
	if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
		console.error(`[graphql-documents] not a folder: ${folder}`);
		refused += 1;
		continue;
	}
	// Operations use fragments of their neighbours, so a folder is one document, as the code generator reads it.
	const definitions = [];
	for (const name of readdirSync(folder).filter((each) => each.endsWith(".graphql"))) {
		try {
			definitions.push(...parse(new Source(readFileSync(path.join(folder, name), "utf8"), name)).definitions);
		} catch (error) {
			console.error(`[graphql-documents] ${name}: ${error.message}`);
			refused += 1;
		}
	}
	operations += definitions.filter(({ kind }) => kind === Kind.OPERATION_DEFINITION).length;
	for (const error of validateLikeSaleor(schema, { kind: Kind.DOCUMENT, definitions })) {
		console.error(`[graphql-documents] ${error.source?.name ?? "?"}: ${error.message}`);
		refused += 1;
	}
}

console.log(`[graphql-documents] ${operations} operations, ${refused} refused (schema ${schemaFile})`);
process.exit(refused ? 1 : 0);
