import { describe, expect, it } from "vitest";
import { parseProductContent, type ContentLabels } from "./editorjs";
import { liftPlainDocuments } from "./product-documents";
import { liftSections, templateFor } from "./product-templates";

const labels: ContentLabels = {
	callout: { tip: "Tip", warn: "Pozor", info: "Info" },
	video: { play: "Prehrať", note: "" },
	navDocuments: "Na stiahnutie",
};
const manual =
	'<a href="https://example.org/manual.pdf" rel="noopener noreferrer">Montážny návod</a> PDF · 753 kB';
const parts = '<a href="https://example.org/files?id=1&amp;download=1">Diely</a> PDF · 1,8 MB';

const plain = (items: unknown[], title = labels.navDocuments, level = 2) => {
	const description = JSON.stringify({
		version: "2.30.8",
		blocks: [
			{ type: "paragraph", data: { text: "Popis" } },
			{ type: "header", data: { text: title, level } },
			{ type: "list", data: { style: "unordered", items } },
		],
	});
	const content = parseProductContent(description, { content: labels })!;
	return liftSections(content.blocks, templateFor(content.template));
};

describe("a plain description ending with a list of PDFs", () => {
	it("moves the files into the usual documents card once, retaining links, order and sizes", () => {
		const result = liftPlainDocuments(plain([manual, parts]), labels);
		expect(result.description).toEqual(["<p>Popis</p>"]);
		const body = result.documents!.body;
		expect(body).toContain('class="maky-docs"');
		expect([...body.matchAll(/href="([^"]+)"/g)].map((match) => match[1])).toEqual([
			"https://example.org/manual.pdf",
			"https://example.org/files?id=1&amp;download=1",
		]);
		expect(body).toContain("Montážny návod");
		expect(body).toContain("PDF · 753 kB");
		expect(body).toContain("PDF · 1,8 MB");
		expect(liftPlainDocuments(result, labels)).toBe(result);
	});

	it("requires the current language’s exact h2 immediately before a final list", () => {
		const german = plain([parts], "Downloads");
		const tail = plain([parts]);
		tail.description.push("<p>Ďalší text</p>");
		for (const source of [german, tail, plain([manual], labels.navDocuments, 3)]) {
			expect(liftPlainDocuments(source, labels)).toBe(source);
		}
		expect(liftPlainDocuments(german, { ...labels, navDocuments: "Downloads" }).documents).toBeTruthy();
	});

	it.each([
		"Bežná odrážka",
		'<a href="javascript:alert(1)">Návod</a> PDF',
		'<a href="//example.org/manual.pdf">Návod</a> PDF',
		'<a href="https://example.org/video">Video</a>',
		manual + parts,
		{ content: manual, items: [parts] },
	])("keeps the original list intact if a row is ambiguous (%j)", (other) => {
		const source = plain([manual, other]);
		expect(liftPlainDocuments(source, labels)).toBe(source);
	});
});
