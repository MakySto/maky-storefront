import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * The photo of a line in the cart and in the checkout summary is described by the product's name in the market's
 * language. Saleor's own alt is the text CFM wrote, in Slovak ("Strešný nosič Thule ProBar EVO …"), and the Canadian
 * and German checkouts carried it (seen live on 2026-12-09). The gallery has its own rule (`lib/photo-alt`), whose
 * first photo is the translated name too. Read from the sources: this suite has no DOM.
 */

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (relativePath: string): string => readFileSync(join(root, relativePath), "utf8");

const PLACES = [
	["src/checkout/views/saleor-checkout/order-summary.tsx", "alt={line.name}"],
	["src/ui/components/cart/cart-drawer-content.tsx", "alt={display.name}"],
	["src/app/[channel]/(main)/cart/page.tsx", "alt={display.name}"],
] as const;

describe("the photo of a cart or checkout line speaks the market's language", () => {
	it.each(PLACES)("%s takes the localized name, never Saleor's alt", (file, expected) => {
		const source = read(file);
		expect(source).toContain(expected);
		expect(source).not.toMatch(/thumbnail\??\.alt|image\??\.alt|imageAlt|photo\??\.alt/);
	});

	it.each(PLACES)("%s takes the photo from the rule that leaves hidden ones out", (file) => {
		const source = read(file);
		expect(source).toMatch(
			/(?:linePhoto\(line\.variant\)|productPhotos\(line\.variant\.product\.media\)\[0\])\?\.url/,
		);
		expect(source).not.toMatch(/thumbnail/);
	});
});
