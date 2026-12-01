import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The card's purchase button beside the quantity stepper has about 120px on a homepage row of five,
 * so its label is the short one (`common.addToCartShort`, see `AddButton`). "In den Warenkorb" did
 * not fit and read "In den Ware…" on the German homepage (2026-11-29). Measured on the live row of
 * five: 89px for the label, "In den Warenkorb" 118px, "Hinzugefügt" and "In den Korb" 83 and 76px.
 * Eleven characters fit; a locale whose short label is longer has to be shortened.
 */
const MESSAGES = join(process.cwd(), "src/i18n/messages");
const FITS = 11;

describe("the short purchase labels", () => {
	const locales = readdirSync(MESSAGES).filter((file) => file.endsWith(".json"));

	it("are read from every locale", () => {
		expect(locales.length).toBeGreaterThanOrEqual(12);
	});

	it.each(locales)("fit the button beside the stepper in %s", (file) => {
		const common = (
			JSON.parse(readFileSync(join(MESSAGES, file), "utf8")) as { common: Record<string, string> }
		).common;
		for (const key of ["addToCartShort", "addedShort"]) {
			expect([...common[key]].length, `${file} common.${key} "${common[key]}"`).toBeLessThanOrEqual(FITS);
		}
	});
});
