export type GenerationPickerLayout = "pair" | "year";

/**
 * The generation picker is a pilot with two layouts of one component. Off unless the server says which one:
 * `MAKY_GENERATION_PICKER=pair` or `year`. Once the owner has chosen, the other layout and this switch go.
 */
export function generationPickerLayout(): GenerationPickerLayout | null {
	const value = process.env.MAKY_GENERATION_PICKER;
	return value === "pair" || value === "year" ? value : null;
}
