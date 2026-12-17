import { renderRole, type ContentLabels } from "./editorjs-content";
import { escapeHtml, sanitizeBlock } from "./editorjs-sanitize";
import type { PageSections } from "./product-templates";

// Some manufacturers use download endpoints without a .pdf extension. The PDF label
// after the link identifies the file. Accept only one link per item and plain metadata.
const PDF_ITEM =
	/^<a href="https:\/\/[^\s"'<>]+"(?: rel="noopener noreferrer")?>[^<>]+<\/a>\s+PDF(?:\s+·\s+[\d,.]+\s*[kMGT]?B)?$/i;

/**
 * Older Editor.js descriptions have no `maky:documents` marker. Recognize only the exact
 * final heading and flat list our plain renderer emits. If any row is ambiguous, keep the
 * entire section where it was, including links, wording and order.
 */
export function liftPlainDocuments(sections: PageSections, labels: ContentLabels): PageSections {
	const { description, documents } = sections;
	if (documents || !labels.navDocuments) return sections;
	if (description.at(-2) !== `<h2>${escapeHtml(labels.navDocuments)}</h2>`) return sections;
	const list = description.at(-1);
	if (!list?.startsWith("<ul><li>") || !list.endsWith("</li></ul>")) return sections;
	const items = list.slice("<ul><li>".length, -"</li></ul>".length).split("</li><li>");
	if (!items.every((item) => PDF_ITEM.test(item))) return sections;

	const result = renderRole(
		{ type: "list", data: { items } },
		{ role: "documents", kind: null },
		null,
		labels,
	);
	if ("problem" in result) return sections;
	return {
		...sections,
		description: description.slice(0, -2),
		documents: { title: null, body: sanitizeBlock(result.body) },
	};
}
