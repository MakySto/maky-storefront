import { isPlaceholderProductImage } from "@/lib/product-image";

export type GalleryMedia = {
	/** Saleor's ProductMedia id — stable across reordering and re-import. */
	id?: string | null;
	/** Stored file. Its path includes the content hash used to identify placeholders. */
	url: string;
	/** Saleor's 1024 px WebP for the gallery and description. */
	photo?: string | null;
	alt?: string | null;
	type?: string | null;
	sortOrder?: number | null;
	metadata?: readonly { key: string; value: string }[] | null;
};

/** CFM marks a picture that shows the system on a vehicle, not this very product, with this public metadata key. */
export const ILLUSTRATIVE_KEY = "cfm_illustrative";

/** CFM's public metadata key for the address a picture came from. */
export const SOURCE_URL_KEY = "cfm_source_url";

export type GalleryImage = {
	id?: string | null;
	url: string;
	originalUrl?: string;
	alt: string | null | undefined;
	/** The picture is an illustration of the system, not of this product: the gallery says so on it. */
	illustrative?: boolean;
	/** Where CFM took the picture from. Two rows with the same source are the same photograph. */
	sourceUrl?: string;
};

/** Exports refer to the stored file even when the gallery uses a generated rendition. */
export function publishedImageUrl(image: Pick<GalleryImage, "url" | "originalUrl">): string {
	return image.originalUrl ?? image.url;
}

type PublishedImage = Pick<GalleryImage, "url" | "originalUrl" | "illustrative" | "sourceUrl">;

/**
 * The gallery as Google and a shared link get it: the structured data, the share image and the Merchant
 * feed all read this one list, so the three name the same main picture.
 *
 * It differs from the gallery on the page in two things. The page labels an illustrative picture; an
 * address in a feed carries no label, so a picture of the product itself goes first when there is one.
 * And a photograph stored twice is named once. Nothing is left out for being illustrative: a product
 * that has no other picture keeps it, and stays in the feed.
 */
export function publishedImageUrls(gallery: readonly PublishedImage[]): string[] {
	const own = gallery.findIndex((image) => !image.illustrative);
	const ordered = own > 0 ? [gallery[own]!, ...gallery.slice(0, own), ...gallery.slice(own + 1)] : gallery;
	const seen = new Set<string>();
	const urls: string[] = [];
	for (const image of ordered) {
		const url = publishedImageUrl(image);
		if (seen.has(url) || (image.sourceUrl && seen.has(image.sourceUrl))) continue;
		seen.add(url);
		if (image.sourceUrl) seen.add(image.sourceUrl);
		urls.push(url);
	}
	return urls;
}

type GalleryProduct = {
	media?: readonly GalleryMedia[] | null;
	thumbnail?: { url: string; alt?: string | null } | null;
	variants?: readonly unknown[] | null;
};

type GalleryVariant = { media?: readonly GalleryMedia[] | null } | null | undefined;

const metadataValue = (item: GalleryMedia, key: string): string | undefined =>
	item.metadata?.find((row) => row.key === key)?.value.trim() || undefined;

// The "no image" placeholder is not a product image — see `lib/product-image.ts`. Dropping it
// here is what keeps it out of the gallery, the product JSON-LD and og:image at once, since
// the PDP takes all three from this function.
const images = (media: readonly GalleryMedia[] | null | undefined): GalleryImage[] =>
	(media ?? [])
		.map((item, index) => ({ item, index }))
		.filter(
			({ item }) =>
				item.type === "IMAGE" &&
				!isPlaceholderProductImage(item.url) &&
				!isPlaceholderProductImage(item.photo),
		)
		.sort((a, b) => {
			const aHasOrder = typeof a.item.sortOrder === "number";
			const bHasOrder = typeof b.item.sortOrder === "number";

			if (aHasOrder && bHasOrder) {
				return a.item.sortOrder! - b.item.sortOrder! || a.index - b.index;
			}
			if (aHasOrder) return -1;
			if (bHasOrder) return 1;
			return a.index - b.index;
		})
		.map(({ item }) => {
			const sourceUrl = metadataValue(item, SOURCE_URL_KEY);
			return {
				id: item.id,
				url: item.photo || item.url,
				...(item.photo && item.photo !== item.url ? { originalUrl: item.url } : {}),
				alt: item.alt,
				...(metadataValue(item, ILLUSTRATIVE_KEY)?.toLowerCase() === "true" ? { illustrative: true } : {}),
				...(sourceUrl ? { sourceUrl } : {}),
			};
		});

/**
 * The PDP gallery, in the order Saleor holds the media — primary first.
 *
 * Saleor variant media is an ADDITIONAL assignment and always a subset of the
 * product's media, never a replacement gallery. Preferring it whenever it is
 * non-empty collapses an 11-image product down to the single hero image that
 * happens to be assigned to its variant — which is exactly what the CFM catalog
 * does: one sale-to-order variant with the primary image assigned to it.
 *
 * So variant media only wins where it carries meaning: a product with a real
 * choice of variants, where each one shows its own images.
 */
export function getGalleryImages(product: GalleryProduct, selectedVariant: GalleryVariant): GalleryImage[] {
	const productImages = images(product.media);
	const variantImages = images(selectedVariant?.media);

	const hasVariantChoice = (product.variants?.length ?? 0) > 1;
	if (hasVariantChoice && variantImages.length > 0) {
		return variantImages;
	}

	if (productImages.length > 0) {
		return productImages;
	}

	if (variantImages.length > 0) {
		return variantImages;
	}

	if (product.thumbnail && !isPlaceholderProductImage(product.thumbnail.url)) {
		// The thumbnail is a rendition, not a media row, so it has no media id.
		return [{ url: product.thumbnail.url, alt: product.thumbnail.alt }];
	}

	// Nothing publishable: the gallery shows its localized "no image" state, and the page
	// falls back to the generic share card.
	return [];
}
