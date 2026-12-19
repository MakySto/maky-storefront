import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const brandCss = readFileSync(join(__dirname, "brand.css"), "utf8");
const shell = readFileSync(join(__dirname, "../ui/components/document-shell.tsx"), "utf8");

/**
 * `--font-sans` named "Geist" while next/font's @font-face family is "GeistSans". Nothing
 * failed: the woff2 was preloaded on every page, `document.fonts` reported it "unloaded",
 * and every visitor read the site in their own system font. The only reliable link between
 * the token and the loaded face is the CSS variable next/font sets on <html>.
 */
describe("brand font token", () => {
	const sans = brandCss.match(/--font-sans:\s*([^;]+);/)?.[1] ?? "";

	it("reads the variable next/font sets, not a guessed family name", () => {
		expect(sans).toMatch(/^var\(--font-geist-sans\b/);
	});

	it("is fed by the <html> class that defines that variable", () => {
		expect(shell).toContain("GeistSans.variable");
	});

	it("loads the full weight range on demand for text beyond Latin", () => {
		expect(sans).toContain("var(--font-geist-full,");
		expect(shell).toContain("GeistFull.variable");
		expect(shell).toMatch(/const GeistFull = localFont\(\{[^}]*preload: false/);
		expect(shell.match(/weight: "100 900"/g)).toHaveLength(2);
	});

	it("keeps the subset paired with its licensed source (regenerate after upgrades)", () => {
		const dir = join(__dirname, "../../node_modules/geist");
		const original = readFileSync(join(dir, "dist/fonts/geist-sans/Geist-Variable.woff2"));
		const latin = readFileSync(join(__dirname, "fonts/Geist-Latin.woff2"));
		// python3 scripts/brand/generate-geist-latin.py --check compares the actual glyph coverage.
		expect(createHash("sha256").update(original).digest("hex")).toBe(
			"46525b05bbf4527d263f8624ca7024c7d0dce3c64430267d30c31c6dd3821e4d",
		);
		expect(createHash("sha256").update(latin).digest("hex")).toBe(
			"b19a6ebb9f965eacff04887d08d25e3dee7aea3167b5bbec2586fcb7e6166297",
		);
		expect(latin.length).toBeLessThan(original.length);
		expect(readFileSync(join(__dirname, "fonts/OFL.txt"), "utf8")).toEqual(
			readFileSync(join(dir, "LICENSE.TXT"), "utf8"),
		);
	});

	it("still ends in a generic family, so a page without the class stays sans-serif", () => {
		expect(sans.trim()).toMatch(/sans-serif$/);
	});
});
