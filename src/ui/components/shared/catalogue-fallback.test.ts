import { createElement, Suspense } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { beginCatalogueNavigation, CatalogueFallback } from "./catalogue-fallback";

function render(destination: "product" | "search" | "category") {
	const fallback = { destination, children: "skeleton" };
	return renderToStaticMarkup(
		createElement(Suspense, { fallback: "waiting" }, createElement(CatalogueFallback, fallback)),
	);
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("window", { setTimeout });
});
afterEach(() => {
	vi.runAllTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("leaves a direct load and unrelated fallbacks alone", () => {
	expect(render("product")).toBe("skeleton");
	beginCatalogueNavigation("product");
	expect(render("category")).toBe("skeleton");
	expect(render("search")).toBe("skeleton");
	expect(render("product")).toBe("waiting");
});

it("bounds the pending fallback even if the request never finishes", () => {
	beginCatalogueNavigation("search");
	expect(render("search")).toBe("waiting");
	vi.advanceTimersByTime(650);
	expect(render("search")).toBe("skeleton");
});

it("does not let a previous timeout clear a newer navigation", () => {
	beginCatalogueNavigation("category");
	vi.advanceTimersByTime(400);
	beginCatalogueNavigation("product");
	vi.advanceTimersByTime(250);
	expect(render("category")).toBe("skeleton");
	expect(render("product")).toBe("waiting");
	vi.advanceTimersByTime(400);
	expect(render("product")).toBe("skeleton");
});
