import { describe, expect, it } from "vitest";
import { trackingInfo } from "./order-tracking";

describe("where a customer follows a parcel", () => {
	it("links a Slovenská pošta number, also when it was typed with spaces", () => {
		expect(trackingInfo("ZB123456789SK")).toEqual({
			number: "ZB123456789SK",
			url: "https://tandt.posta.sk/zasielky/ZB123456789SK",
		});
		expect(trackingInfo(" zb 123 456 789 sk ")).toEqual({
			number: "zb 123 456 789 sk",
			url: "https://tandt.posta.sk/zasielky/ZB123456789SK",
		});
	});

	it("links a FedEx number", () => {
		expect(trackingInfo("1234 5678 9012")?.url).toBe("https://www.fedex.com/fedextrack/?trknbr=123456789012");
	});

	it("uses the address when the shipment carries one, and only a safe one", () => {
		expect(trackingInfo("https://carrier.example/t/1")).toEqual({
			number: null,
			url: "https://carrier.example/t/1",
		});
		expect(trackingInfo("javascript:alert(1)")).toEqual({ number: "javascript:alert(1)", url: null });
	});

	it.each(["RR123456789CZ", "12345678901234", "PALETA 7"])(
		"prints %s without guessing a carrier",
		(number) => {
			expect(trackingInfo(number)).toEqual({ number, url: null });
		},
	);

	it.each(["", "  ", null, undefined])("says nothing without a number (%#)", (value) => {
		expect(trackingInfo(value)).toBeNull();
	});
});
