import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { AbstractIntlMessages } from "next-intl";
import { describe, expect, it } from "vitest";
import { storefrontClientMessages } from "./storefront-client-messages";

const catalogs = readdirSync("src/i18n/messages").filter((file) => file.endsWith(".json"));

// Keep literal useTranslations namespaces in sync with what the market layout sends.
// Bare useTranslations() and checkout-relative keys are covered separately below.
function marketNamespaces() {
	const roots = ["src/app/[channel]", "src/ui", "src/hooks", "src/providers", "src/lib"];
	const files = roots.flatMap((root) =>
		readdirSync(root, { recursive: true, encoding: "utf8" })
			.filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
			.map((name) => join(root, name)),
	);
	files.push(
		"src/checkout/components/b2b/payment-lock-recovery.tsx",
		"src/checkout/components/promo-code/promo-code-box.tsx",
	);
	const namespaces = new Set<string>();
	for (const file of files) {
		const source = readFileSync(file, "utf8");
		for (const match of source.matchAll(/\buseTranslations\(\s*["']([^"']+)["']/g)) {
			namespaces.add(match[1]);
		}
	}
	return namespaces;
}

describe("storefrontClientMessages", () => {
	const namespaces = marketNamespaces();
	it.each(catalogs)("keeps shared strings and leaves %s intact for server rendering", (file) => {
		const source = JSON.parse(readFileSync(join("src/i18n/messages", file), "utf8")) as AbstractIntlMessages;
		const original = structuredClone(source);
		const client = storefrontClientMessages(source);
		for (const key of namespaces) expect(client).toHaveProperty(key);
		for (const key of [
			"promo",
			"paymentLock",
			"errors",
			"firstName",
			"addressForm",
			"summary",
			"contactSection",
		]) {
			expect(client).toHaveProperty("checkout." + key);
		}
		for (const key of [
			"tyrePages",
			"brands",
			"search",
			"checkout.payment",
			"checkout.confirmation",
			"checkout.shipping",
		]) {
			expect(client).not.toHaveProperty(key);
		}
		// The selector's link to the photos' authors, without the words of the page it opens.
		expect(Object.keys(client.photoCredits!)).toEqual(["title"]);
		expect(source).toEqual(original);
	});
});
