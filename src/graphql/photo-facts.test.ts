import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Kind, parse, visit, type FieldNode } from "graphql";
import { describe, expect, it } from "vitest";

/**
 * Every photograph the shop asks Saleor for comes with what tells whether it may be shown (`PhotoFacts`).
 *
 * Two mistakes would pass everything else: a query that reads `media` without those fields would show a photo
 * CFM has hidden, and the types would only say that the field is missing where somebody thought of it; and
 * `thumbnail` of a product or an order line is the file of the first row, which during an exchange is the hidden
 * one, without a word about it (`src/lib/product-photos.ts`).
 *
 * A selection of nothing but `id` is no photograph: a variant's `media` is read that way, to say which of the
 * product's photographs are its own.
 */
const files = ["src/graphql", "src/checkout/graphql"].flatMap((dir) =>
	readdirSync(dir)
		.filter((name) => name.endsWith(".graphql"))
		.map((name) => join(dir, name)),
);

const WITH_THE_FACTS = new Set(["PhotoFacts", "GalleryMedia"]);

const isComplete = ({ selectionSet }: FieldNode): boolean => {
	const parts = selectionSet?.selections ?? [];
	const onlyIds = parts.every((part) => part.kind === Kind.FIELD && part.name.value === "id" && !part.alias);
	return (
		onlyIds || parts.some((part) => part.kind === Kind.FRAGMENT_SPREAD && WITH_THE_FACTS.has(part.name.value))
	);
};

describe("photographs in GraphQL documents", () => {
	it.each(files)("%s asks for no photograph without the facts about it", (file) => {
		const faults: string[] = [];
		visit(parse(readFileSync(file, "utf8")), {
			Field(field) {
				const line = `line ${field.loc?.startToken.line}`;
				if (field.name.value === "thumbnail") faults.push(`${line}: thumbnail`);
				if (field.name.value === "media" && !isComplete(field)) {
					faults.push(`${line}: media without ...PhotoFacts`);
				}
			},
		});
		expect(faults).toEqual([]);
	});

	it.each(["src/graphql/PhotoFactsFragment.graphql", "src/checkout/graphql/checkout.graphql"])(
		"%s defines the facts in full",
		(file) => {
			const fragment = /fragment PhotoFacts on ProductMedia \{([\s\S]*?)\n\}/.exec(
				readFileSync(file, "utf8"),
			);
			const fields = (fragment?.[1] ?? "").replace(/#.*$/gm, "").replace(/\s+/g, " ").trim();
			expect(fields).toBe("type externalReference metadata { key value }");
		},
	);

	it("the gallery's fragment carries them on", () => {
		expect(readFileSync("src/graphql/GalleryMediaFragment.graphql", "utf8")).toMatch(/^\t\.\.\.PhotoFacts$/m);
	});
});
