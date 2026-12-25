import { formatProductAttributeValue, type AttributeInput } from "@/lib/product-attributes";

/** One parameter of the product as the parameter sheet on the page prints it. */
export interface ProductFact {
	readonly label: string;
	readonly value: string;
}

/**
 * The parameters somebody may be asking about, so the form can answer before the question is sent. The same
 * rows and the same words as in the sheet above. Nothing is worked out from them, and a row that is only a
 * yes or a no is left out: on its own it answers no question.
 */
export function productFacts(
	attributes: readonly AttributeInput[],
	sheet: readonly ProductFact[],
	locale: string,
): ProductFact[] {
	const rows = attributes.flatMap((attribute) => {
		const label = attribute.attribute.name?.trim();
		const value = formatProductAttributeValue(attribute, locale).join(", ");
		return label && value ? [{ label, value }] : [];
	});
	const known = new Set(rows.map(({ label }) => label.toLowerCase()));
	return [
		...rows,
		...sheet.flatMap(({ label, value }) => (known.has(label.toLowerCase()) ? [] : [{ label, value }])),
	];
}
