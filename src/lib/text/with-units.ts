/** Keep a measure on one line. Skip tags in the sanitized HTML, including links, alt text and titles. */
export function withUnits(html: string): string {
	return html.replace(
		/<[^>]*>|(\d) (?=(?:kg|g|mm|cm|m|km\/h|km|l|ml|°C|V|W|kW|MB|%)(?![\p{L}\p{N}]))/gu,
		(match, digit: string | undefined) => (digit ? `${digit}\u00a0` : match),
	);
}
