import { readFileSync } from "node:fs";
import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { VehiclePicture } from "@/lib/vehicle-media/released";
import { ModelTiles } from "./model-tiles";

vi.mock("next-intl/server", () => ({
	getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
		createTranslator({
			locale,
			messages: JSON.parse(readFileSync(`src/i18n/messages/${locale}.json`, "utf8")) as never,
			namespace: namespace as never,
		}),
}));

const picture: VehiclePicture = {
	alt: "",
	credited: false,
	variants: [{ width: 320, height: 213, format: "webp", url: "/vehicle-media/sk/fabia.webp" }],
};
const model = (name: string, shown?: VehiclePicture | null) => ({
	id: name,
	href: `/sk/stresne-nosice/skoda/${name.toLowerCase()}`,
	name,
	facts: { from: 1999, to: null, body: "hatchback" as const },
	picture: shown,
});
const tiles = async (...models: ReturnType<typeof model>[]) => {
	const html = renderToStaticMarkup(await ModelTiles({ channel: "sk-eur", models }));
	return [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(([, href, inner]) => ({
		href: href!,
		html: inner!,
		text: inner!
			.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " ")
			.trim(),
	}));
};

describe("the models of a make", () => {
	it("say the model, its body and its years, with a photo and without one", async () => {
		const [fabia] = await tiles(model("Fabia", picture));
		const [plain] = await tiles(model("Fabia"));
		expect(fabia!.text).toBe("Fabia Hatchback od 1999");
		expect(plain!.text).toBe(fabia!.text);
		expect(fabia!.html).toContain("/vehicle-media/sk/fabia.webp");
		expect(fabia!.href).toBe("/sk/stresne-nosice/skoda/fabia");
	});

	it("keep the place of the photo on every tile once one has it, and on none when none has", async () => {
		const place = "aspect-3/2 w-full";
		const mixed = await tiles(model("Fabia", picture), model("Favorit", null));
		expect(mixed.every(({ html }) => html.includes(place))).toBe(true);
		expect(mixed[1]!.html).not.toContain("<img");
		const none = await tiles(model("Fabia", null), model("Favorit", null));
		expect(none.some(({ html }) => html.includes(place))).toBe(false);
	});

	it("load the first four photos with the page and the others when they are scrolled to", async () => {
		const html = (await tiles(...["A", "B", "C", "D", "E"].map((name) => model(name, picture)))).map(
			(t) => t.html,
		);
		expect(html.map((tile) => /loading="(\w+)"/.exec(tile)![1])).toEqual([
			"eager",
			"eager",
			"eager",
			"eager",
			"lazy",
		]);
	});
});
