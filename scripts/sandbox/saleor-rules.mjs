/**
 * What Saleor 3.23.31 refuses and graphql-js 16 lets through.
 *
 * `$languageCode: LanguageCodeEnum! = SK` is legal GraphQL and passes the code generator and `validate()` of
 * graphql-js 16. Saleor's server (graphql-core) answers HTTP 400 for the whole operation:
 *
 *   Variable "$languageCode" of type "LanguageCodeEnum!" is required and will not use the default value.
 *   Perhaps you meant to use type "LanguageCodeEnum".
 *
 * The order detail sent exactly that from 2026-11-03, and nothing in the repository noticed. The stand-in shop
 * and `scripts/checks/graphql-documents.mjs` run the rule below next to the standard ones, so the same query
 * fails here before it reaches the real server.
 */
import { GraphQLError, Kind, print, specifiedRules, validate } from "graphql";

/** @type {import("graphql").ValidationRule} */
export function VariablesDefaultValueAllowedRule(context) {
	return {
		VariableDefinition(node) {
			if (node.type.kind !== Kind.NON_NULL_TYPE || !node.defaultValue) return;
			context.reportError(
				new GraphQLError(
					`Variable "$${node.variable.name.value}" of type "${print(
						node.type,
					)}" is required and will not use the default value. Perhaps you meant to use type "${print(
						node.type.type,
					)}".`,
					{ nodes: [node] },
				),
			);
		},
	};
}

/** The standard rules and the one above. */
export const saleorRules = [...specifiedRules, VariablesDefaultValueAllowedRule];

/**
 * @param {import("graphql").GraphQLSchema} schema
 * @param {import("graphql").DocumentNode} document
 */
export const validateLikeSaleor = (schema, document) => validate(schema, document, saleorRules);
