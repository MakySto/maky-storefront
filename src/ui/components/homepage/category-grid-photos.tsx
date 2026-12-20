import { getHomeCategoryImages, type CategoryImages } from "@/lib/homepage/showcase";
import type { Scenery } from "@/lib/homepage/scenery";
import { CategoryGrid, type CategoryTilePhotos } from "./category-grid";

/**
 * The category tiles with their pictures. Rendered inside a Suspense boundary whose fallback is
 * `<CategoryGrid photos={null} />` — the same tiles, same size, without pictures — so the swap
 * moves nothing.
 *
 * A tile's picture is its scenery photo when one is set (`storefront-imagery.ts`, or Payload),
 * otherwise the category's own image in Saleor, shown whole as a cut-out.
 */
export async function CategoryGridPhotos({
	channel,
	offered,
	tiles,
}: {
	channel: string;
	/** The slugs this market sells — the page reads them once for this and for the fallback. */
	offered: readonly string[];
	/** Already resolved by the page for the hero, including any owner's overrides. */
	tiles?: Scenery["tiles"];
}) {
	if (offered.length < 2) return null;

	let images: CategoryImages | null = null;
	const missing = offered.filter((slug) => !tiles?.[slug]);
	if (missing.length) {
		try {
			images = await getHomeCategoryImages(channel, missing);
		} catch (error) {
			console.warn(
				`[Homepage] category photos left out for ${channel}:`,
				error instanceof Error ? error.message : error,
			);
		}
	}

	const photos: Record<string, CategoryTilePhotos[string]> = {};
	for (const slug of offered) {
		const photo = tiles?.[slug];
		const fallback = images?.[slug];
		if (photo) photos[slug] = { url: photo.url, position: photo.position, kind: "scene" };
		else if (fallback) photos[slug] = { url: fallback, position: "50% 50%", kind: "studio" };
	}
	return <CategoryGrid photos={photos} offered={offered} />;
}
