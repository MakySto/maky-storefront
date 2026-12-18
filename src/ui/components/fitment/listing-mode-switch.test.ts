import { readFileSync } from "node:fs";
import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CHANNEL_MAP } from "@/lib/channel-map";
import { TyreListingFilter } from "./tyre-listing-filter";
import { VehicleListingFilter } from "./vehicle-listing-filter";

type Messages = Record<"fitment" | "tyreSize", Record<string, string>>;
const messagesFor = (locale: string) =>
	JSON.parse(
		readFileSync(new URL(`../../../i18n/messages/${locale}.json`, import.meta.url), "utf8"),
	) as Messages;

vi.mock("next-intl/server", () => ({
	getTranslations: async ({ locale, namespace }: { locale: string; namespace: keyof Messages }) =>
		createTranslator({ locale, namespace, messages: messagesFor(locale) }),
}));
vi.mock("next/navigation", () => ({ useParams: () => ({}) }));
vi.mock("@/lib/fitment/selector-actions", () => ({}));
vi.mock("@/ui/components/vehicle/vehicle-quick-select", () => ({}));
vi.mock("@/ui/components/vehicle/vehicle-selector-launcher", () => ({
	VehicleSelectorLauncher: ({ label }: { label: string }) => label,
}));
vi.mock("@/ui/components/vehicle/tyre-size-launcher", () => ({
	TyreSizeLauncher: ({ label }: { label: string }) => label,
}));

describe("the saved choice and the two listing modes", () => {
	it.each(Object.values(CHANNEL_MAP))(
		"$locale keeps both labels and the accessible selection",
		async ({ saleorSlug: channel, locale }) => {
			const { fitment, tyreSize } = messagesFor(locale);
			const vehicleLabel = "Škoda Octavia NX · 2023";
			const size = "205/55 R17";
			const vehicle = renderToStaticMarkup(
				await VehicleListingFilter({
					channel,
					basePath: "/stresne-nosice",
					searchParams: {},
					filter: { state: "active", vehicleLabel, productIds: ["a"], monthDependent: true, isDemo: false },
				}),
			);
			const tyre = renderToStaticMarkup(
				await TyreListingFilter({
					channel,
					basePath: "/snehove-retaze",
					searchParams: {},
					filter: { state: "active", size, productIds: ["b"], answers: {} },
				}),
			);
			expect(vehicle).toContain(fitment.listingApply);
			expect(vehicle).toContain(fitment.listingActive.replace("{vehicle}", vehicleLabel));
			expect(vehicle).toContain(fitment.listingChangeVehicle);
			expect(vehicle).toContain('data-testid="listing-month-note"');
			expect(vehicle).toContain(fitment.listingModeVehicle);
			expect(tyre).toContain(tyreSize.listingActive.replace("{size}", size));
			expect(tyre).toContain(tyreSize.fitChange);
			expect(tyre).toContain(tyreSize.listingModeTyres.replace("{size}", size));
			for (const [html, words] of [
				[vehicle, fitment],
				[tyre, tyreSize],
			] as const) {
				expect(html).toContain(words.listingModeAll);
				expect(html).toContain(`aria-label="${renderToStaticMarkup(words.listingModeGroup)}"`);
				expect(html.match(/aria-current="true"/g)).toHaveLength(1);
				expect(html.match(/rel="nofollow"/g)).toHaveLength(2);
			}
		},
	);

	it("has a complete label when the active car has no printable name", async () => {
		const html = renderToStaticMarkup(
			await VehicleListingFilter({
				channel: "sk-eur",
				basePath: "/stresne-nosice",
				searchParams: {},
				filter: {
					state: "active",
					vehicleLabel: null,
					productIds: ["a"],
					monthDependent: false,
					isDemo: false,
				},
			}),
		);
		expect(html).toContain("Produkty pre vaše vozidlo");
		expect(html).not.toContain("overené pre .");
	});
});
