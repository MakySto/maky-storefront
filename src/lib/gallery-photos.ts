import { isPlaceholderProductImage } from "@/lib/product-image";

/**
 * A photograph in a product description is the same file as one in the product's gallery: CFM
 * uploads the gallery to Saleor from `https://carfitmanager.com/media/…` and writes the same address
 * into the text. Saleor keeps its own copy, so the page can show that copy and need not ask the
 * CFM server for it. CFM leaves the address the copy came from on the gallery item's public
 * metadata under `cfm_source_url`; this finds the item by it.
 *
 * The same item holds the photograph's `alt`. Saleor's image block does not: it keeps the file, the
 * caption and a few more fields and drops every other key, so an alt CFM writes into the block never
 * arrives. CFM holds the alt of each photograph in the gallery, where Saleor does keep it, and the
 * description's photograph takes it from there (`data.alt`, drawn as the `alt` of the picture). The
 * visible caption under the picture stays the description's own text.
 *
 * A photograph with no match (an item CFM has not marked yet, or one the gallery does not hold)
 * stays as the text has it, and its alt is the caption, as it always was. The rewrite changes where a
 * picture comes from and what it is called for a screen reader, never whether it shows.
 */
export const GALLERY_SOURCE_KEY = "cfm_source_url";

/**
 * The addresses the same photograph had before, as a JSON array (CFM's `PRODUCT_PHOTO_V1`, §3). When CFM's
 * gallery holds the photograph in another file, `cfm_source_url` becomes the new file's address and the old one
 * is added here; a description that has not been published since still names the old one. Optional: without it
 * only `cfm_source_url` counts, and `""` and `"[]"` mean the same as no key.
 */
export const GALLERY_PREVIOUS_SOURCES_KEY = "cfm_previous_source_urls";

/** Where Saleor serves its own media: the two hosts `next.config.js` already knows. Anything else is not taken. */
const SALEOR_MEDIA = /^https:\/\/(?:cdn|api)\.maky\.store\/[^\s"'<>?#]+$/;

type MetadataRow = { key: string; value: string };

export type PhotoSourceMedia = {
	url: string;
	/** The gallery item's alternative text, as CFM wrote it: what the description's photograph is called. */
	alt?: string | null;
	/** `url(size: 1024, format: WEBP)`: the copy a description shows, already at its size. */
	photo?: string | null;
	type?: string | null;
	metadata?: readonly MetadataRow[] | null;
};

/** The longest alt taken from the gallery: a screen reader reads a description, not a paragraph. */
const MAX_ALT_LENGTH = 300;

type Marked = { readonly metadata?: readonly MetadataRow[] | null };

function previousSources(metadata: readonly MetadataRow[] | null | undefined): string[] {
	const value = metadata?.find((row) => row.key === GALLERY_PREVIOUS_SOURCES_KEY)?.value;
	if (!value) return [];
	try {
		const list: unknown = JSON.parse(value);
		return Array.isArray(list)
			? list.flatMap((url) => (typeof url === "string" && url.trim() ? [url.trim()] : []))
			: [];
	} catch {
		return [];
	}
}

/**
 * One product's gallery rows by every address CFM knows their photograph under. The first row wins: Saleor hands
 * the media in gallery order, and two rows that claim one address are the same photograph. An address some
 * photograph has today is that photograph's, whatever another one used to have.
 */
export function byPhotoAddress<T extends Marked>(rows: readonly T[]): Map<string, T> {
	const found = new Map<string, T>();
	const claim = (address: string | undefined, row: T) => {
		if (address && !found.has(address)) found.set(address, row);
	};
	for (const row of rows)
		claim(row.metadata?.find(({ key }) => key === GALLERY_SOURCE_KEY)?.value.trim(), row);
	for (const row of rows) for (const address of previousSources(row.metadata)) claim(address, row);
	return found;
}

/** The gallery's photographs by the address CFM took them from: Saleor's copy and the alt CFM wrote. */
function galleryPhotos(media: readonly PhotoSourceMedia[] | null | undefined) {
	return byPhotoAddress(
		(media ?? []).flatMap(({ type, url, photo, alt, metadata }) => {
			const copy = photo ?? "";
			if (type !== "IMAGE" || isPlaceholderProductImage(url) || !SALEOR_MEDIA.test(copy)) return [];
			const name = (alt ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_ALT_LENGTH).trim();
			return [{ copy, alt: name || null, metadata }];
		}),
	);
}

export function galleryPhotoMap(media: readonly PhotoSourceMedia[] | null | undefined): Map<string, string> {
	return new Map([...galleryPhotos(media)].map(([source, { copy }]) => [source, copy]));
}

/**
 * The Editor.js document of a description with its photographs pointed at the gallery's copies.
 * Anything that is not a readable Editor.js document comes back untouched.
 */
export function withGalleryPhotos<T extends string | null | undefined>(
	description: T,
	media: readonly PhotoSourceMedia[] | null | undefined,
): T | string {
	if (!description) return description;
	const photos = galleryPhotos(media);
	if (photos.size === 0) return description;
	let document: unknown;
	try {
		document = JSON.parse(description);
	} catch {
		return description;
	}
	const blocks = (document as { blocks?: unknown } | null)?.blocks;
	if (!Array.isArray(blocks)) return description;

	let changed = false;
	for (const block of blocks) {
		if (!block || typeof block !== "object" || (block as { type?: unknown }).type !== "image") continue;
		const data = (block as { data?: unknown }).data;
		const file = data && typeof data === "object" ? (data as { file?: unknown }).file : null;
		if (!file || typeof file !== "object") continue;
		const url = (file as { url?: unknown }).url;
		const photo = typeof url === "string" ? photos.get(url.trim()) : undefined;
		if (photo) {
			(file as { url: string }).url = photo.copy;
			if (photo.alt) (data as { alt?: string }).alt = photo.alt;
			changed = true;
		}
	}
	return changed ? JSON.stringify(document) : description;
}
