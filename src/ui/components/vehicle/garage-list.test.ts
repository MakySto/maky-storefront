import { readFileSync } from "node:fs";
import { NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { VehiclePicture } from "@/lib/vehicle-media/released";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/lib/garage/actions", () => ({}));
vi.mock("./choose-generation", () => ({ ChooseGeneration: () => null }));

import { GarageList, type GarageListVehicle } from "./garage-list";
import { InUseVehicle } from "./in-use-vehicle";

const messages = JSON.parse(readFileSync("src/i18n/messages/sk-SK.json", "utf8")) as never;
const render = (node: ReturnType<typeof createElement>) =>
	renderToStaticMarkup(
		createElement(
			NextIntlClientProvider,
			{ locale: "sk-SK", messages, timeZone: "Europe/Bratislava" } as never,
			node,
		),
	);

const picture: VehiclePicture = {
	alt: "",
	credited: true,
	variants: [{ width: 320, height: 213, format: "webp", url: "/vehicle-media/sk/passat.webp" }],
};
const passat: GarageListVehicle = {
	makeName: "VOLKSWAGEN",
	modelName: "Passat Variant",
	generationName: "B8",
	year: 2019,
	roofType: null,
	unresolved: false,
};

describe("a car in the garage", () => {
	const list = (...vehicles: GarageListVehicle[]) =>
		render(createElement(GarageList, { vehicles, activeIndex: 0 }));
	const inUse = (shown?: VehiclePicture | null) =>
		render(
			createElement(InUseVehicle, {
				label: "BMW Rad 5 G30",
				year: 2019,
				roofType: null,
				picture: shown,
				atLimit: false,
			}),
		);

	it("is shown by its photo beside the name, and by the sign when it has none", () => {
		expect(list({ ...passat, picture })).toContain("/vehicle-media/sk/passat.webp");
		expect(list({ ...passat, picture })).toContain("VOLKSWAGEN Passat Variant B8");
		for (const html of [list(passat), list({ ...passat, picture: null }), inUse(), inUse(null)]) {
			expect(html).not.toContain("<img");
			expect(html).toContain("lucide-car");
		}
	});

	it("has it while it is in use and not saved yet", () => {
		expect(inUse(picture)).toContain("/vehicle-media/sk/passat.webp");
	});
});
