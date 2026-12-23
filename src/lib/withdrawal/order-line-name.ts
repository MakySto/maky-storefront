import { tyreChoiceFromMetadata, type MetadataItem } from "@/lib/tyre-size/line-metadata";

/**
 * What a purchased line is CALLED on the withdrawal form, the stored notice, the A4 and the e-mails.
 *
 * One function, so those five places cannot disagree, and built only from what the order itself
 * recorded: a deleted variant or a renamed product does not change what the customer bought.
 *
 * The parts are the product, the tyre size chosen on the line (snow chains and socks carry it in the
 * line's public metadata, `lib/tyre-size`), and the variant label: "Snehové reťaze · 205/55 R16 ·
 * súprava". Two lines of one product differ by exactly these parts, so none of them is optional
 * decoration. A part that repeats another one is left out.
 */
export interface HistoricalOrderLine {
	readonly productName?: string | null;
	readonly variantName?: string | null;
	readonly translatedProductName?: string | null;
	readonly translatedVariantName?: string | null;
	readonly productSku?: string | null;
	readonly productVariantId?: string | null;
	readonly metadata?: readonly MetadataItem[] | null;
}

export const ORDER_LINE_NAME_SEPARATOR = " · ";

/** Shown when the order recorded no product name at all; the line itself is still there to choose. */
export const UNNAMED_ORDER_LINE = "Položka objednávky";

function text(value: string | null | undefined): string {
	return (value ?? "")
		.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export interface HistoricalOrderLineName {
	readonly productName: string;
	readonly variantName: string | null;
	/** Size and variant, in display order, without the product name. `null` when the line has neither. */
	readonly detail: string | null;
	/** The whole name as it is stored and printed. */
	readonly fullName: string;
}

export function historicalOrderLineName(line: HistoricalOrderLine): HistoricalOrderLineName {
	// The order's own language first: it is the name the customer saw when they bought it.
	const productName = text(line.translatedProductName) || text(line.productName) || UNNAMED_ORDER_LINE;

	const choice = tyreChoiceFromMetadata(line.metadata);
	const size = choice?.mode === "size" ? text(choice.size) : "";

	const variant = text(line.translatedVariantName) || text(line.variantName);
	// Saleor names an unnamed variant after its id or SKU, which tells the customer nothing.
	const variantIsNoise =
		variant === "" ||
		variant === text(line.productVariantId) ||
		variant === text(line.productSku) ||
		variant === productName;

	const parts: string[] = [];
	if (size && !(!variantIsNoise && variant.includes(size))) parts.push(size);
	if (!variantIsNoise) parts.push(variant);

	const detail = parts.length > 0 ? parts.join(ORDER_LINE_NAME_SEPARATOR) : null;
	return {
		productName,
		variantName: variantIsNoise ? null : variant,
		detail,
		fullName: detail ? `${productName}${ORDER_LINE_NAME_SEPARATOR}${detail}` : productName,
	};
}
