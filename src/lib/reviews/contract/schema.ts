import { ContractSchemaValidator, type SchemaViolation } from "@/lib/forms/contract-schema-validator";
import { type ReviewsOperations } from "./types.generated";
import contract from "./reviews-v1/schema.json";
import registry from "./reviews-v1/operations.json";

/**
 * The reviews-v1 contract at run time: what an operation is called, which status it answers with and
 * whether an answer has the promised shape. Read from the vendored files, so nothing here restates them.
 */

export type ReviewsOperation = keyof ReviewsOperations;

const signed: Readonly<Record<string, { path: string; response: string; status: number }>> = registry.signed;

export const signedOperation = (operation: ReviewsOperation) => signed[operation];

const validators = new Map<string, ContractSchemaValidator>();

/** What is wrong with `value` as the contract's `definition`; empty when nothing is. */
export function contractViolations(definition: string, value: unknown): SchemaViolation[] {
	let validator = validators.get(definition);
	if (!validator) {
		validator = new ContractSchemaValidator({ $defs: contract.$defs, $ref: `#/$defs/${definition}` });
		validators.set(definition, validator);
	}
	return validator.validate(value);
}
