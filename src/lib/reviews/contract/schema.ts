import { ContractSchemaValidator, type SchemaViolation } from "@/lib/forms/contract-schema-validator";
import { type ReviewsOperations } from "./types.generated";
import older from "./reviews-v1/compat/schema-1.1.0.json";
import contract from "./reviews-v1/schema.json";
import registry from "./reviews-v1/operations.json";

/**
 * The reviews-v1 contract at run time: what an operation is called, which status it answers with and
 * whether an answer has the promised shape. Read from the vendored files, so nothing here restates them.
 */

export type ReviewsOperation = keyof ReviewsOperations;

/** The revisions a CMS may answer in. This web is written for the last one and still reads the one before. */
export type Revision = "1.1" | "1.2";
export const REVISION = "1.2" satisfies Revision;
export const REVISION_HEADER = registry.revision.header;

const signed: Readonly<Record<string, { path: string; response: string; status: number }>> = registry.signed;

export const signedOperation = (operation: ReviewsOperation) => signed[operation];

const validators = new Map<string, ContractSchemaValidator>();

/** What is wrong with `value` as the contract's `definition`; empty when nothing is. */
export function contractViolations(
	definition: string,
	value: unknown,
	revision: Revision = REVISION,
): SchemaViolation[] {
	const key = `${revision} ${definition}`;
	let validator = validators.get(key);
	if (!validator) {
		const { $defs } = revision === "1.1" ? older : contract;
		validator = new ContractSchemaValidator({ $defs, $ref: `#/$defs/${definition}` });
		validators.set(key, validator);
	}
	return validator.validate(value);
}
