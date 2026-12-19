import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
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

	/**
	 * Without a declared range the browser has to download a face to learn what it holds. Measured in
	 * Chromium on 2026-12-19: a star, a check mark or a Greek letter on the page fetched the full file
	 * as well, 99 kB of fonts where the single file had been 58.5 kB, and the star is not even in it.
	 */
	describe("declared character ranges", () => {
		const declared = JSON.parse(readFileSync(join(__dirname, "fonts/unicode-ranges.json"), "utf8")) as {
			latin: string;
			full: string;
		};
		const face = (name: string) =>
			shell.match(new RegExp(`const ${name} = localFont\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? "";
		const rangeOf = (name: string) =>
			face(name).match(/prop: "unicode-range",\s*value:\s*"([^"]+)"/)?.[1] ?? "";
		const codes = (range: string) =>
			range.split(",").map((part) => {
				const [from, to = from] = part.replace("U+", "").split("-");
				return [parseInt(from, 16), parseInt(to, 16)] as const;
			});
		const holds = (range: string, code: number) =>
			codes(range).some(([from, to]) => code >= from && code <= to);

		it("declares for each face what the generator read from the files", () => {
			// python3 scripts/brand/generate-geist-latin.py --check compares the JSON with the fonts.
			expect(rangeOf("GeistSans")).toBe(declared.latin);
			expect(rangeOf("GeistFull")).toBe(declared.full);
		});

		it("gives the second file only what the first lacks", () => {
			for (const [from, to] of codes(declared.full)) {
				for (let code = from; code <= to; code++) expect(holds(declared.latin, code)).toBe(false);
			}
		});

		it("never needs the second file for the shop's own words, in any of the twelve languages", () => {
			const dir = join(__dirname, "../i18n/messages");
			const files = readdirSync(dir).filter((name) => name.endsWith(".json"));
			expect(files).toHaveLength(12);
			for (const name of files) {
				const beyond = [...new Set(readFileSync(join(dir, name), "utf8"))].filter((character) =>
					holds(declared.full, character.codePointAt(0) ?? 0),
				);
				expect(beyond, name).toEqual([]);
			}
		});

		it("covers the letters and signs of every market's prices", () => {
			const sample =
				"áäčďéěíĺľňóôŕřšťúůýž ąćęłńśźż ăâîșț őű ßöü àçèêëïœù ñ¿¡ ìò €$£ zł Kč Ft \u00a0–„“”’…×°²™®";
			for (const character of sample)
				expect(holds(declared.latin, character.codePointAt(0) ?? 0), character).toBe(true);
		});
	});

	it("still ends in a generic family, so a page without the class stays sans-serif", () => {
		expect(sans.trim()).toMatch(/sans-serif$/);
	});
});
