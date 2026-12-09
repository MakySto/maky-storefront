import { describe, expect, it } from "vitest";
import es from "./messages/es-ES.json";

/**
 * The Spanish checkout speaks to the customer as "tú", as its other 90-odd texts do ("Revisa la dirección",
 * "Introduce tu correo"). Its address messages said "usted" ("Revise el código postal o elija la provincia"), so one
 * screen used both (seen live on 2026-12-09). The rest of the Spanish shop (vehicle selector, configurator) still uses
 * "usted"; whether to change that is a decision about the whole shop, not this list.
 */

const USTED =
	/\b(Introduzca|Introdúzcalo|Elija|Revise|Revíselo|Compruebe|modifique|añádalo|Seleccione|Indique|Pulse)\b/i;

function texts(node: unknown, path: string): Array<[string, string]> {
	if (typeof node === "string") return [[path, node]];
	if (!node || typeof node !== "object") return [];
	return Object.entries(node).flatMap(([key, value]) => texts(value, `${path}.${key}`));
}

describe("Spanish checkout register", () => {
	it("addresses the customer as tú everywhere in the checkout", () => {
		const usted = texts(es.checkout, "checkout").filter(([, text]) => USTED.test(text));
		expect(usted).toEqual([]);
	});
});
