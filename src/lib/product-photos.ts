import { isPlaceholderProductImage } from "@/lib/product-image";

/**
 * Which photographs of a product may be shown, and once each (CFM's `PRODUCT_PHOTO_V1`, §3, §6 and §8 A).
 *
 * CFM never deletes a photograph it replaces: the old file's addresses have to keep answering. The old media
 * row stays in Saleor and is marked hidden, and the new one is uploaded hidden and shown once it is ready. So
 * a gallery as Saleor returns it also holds rows nobody may see, and NOT always at its end: during an
 * exchange CFM first puts the new photograph in its place and only then uncovers it (`gallery_lane.py`,
 * `_order` before `_switch`), and a run that stops between the two leaves a hidden photograph first. That is
 * why nothing in this shop asks Saleor for `thumbnail`: it is the file of the first row whatever its state,
 * and it carries nothing by which its state could be told. Every surface reads `media` with `...PhotoFacts`
 * and goes through `productPhotos` before it takes the first, the second or the main photograph, and before
 * an address is matched. `src/graphql/photo-facts.test.ts` refuses a query that does not.
 */

/** Today's address of the photograph in CFM. */
export const GALLERY_SOURCE_KEY = "cfm_source_url";

/**
 * The addresses the same photograph had before, as a JSON array (§3). When CFM's gallery holds the photograph
 * in another file, `cfm_source_url` becomes the new file's address and the old one is added here; a description
 * that has not been published since still names the old one. Optional: without it only `cfm_source_url` counts,
 * and `""` and `"[]"` mean the same as no key.
 */
export const GALLERY_PREVIOUS_SOURCES_KEY = "cfm_previous_source_urls";

/** When CFM hid the photograph. Anything but an empty value means hidden. */
export const PHOTO_HIDDEN_KEY = "cfm_hidden_at";

/** How the `externalReference` of a row uploaded by CFM's gallery begins. */
const CFM_UPLOAD_REFERENCE = "cfm:media:";

export type MetadataRow = { readonly key: string; readonly value: string };

/** What the GraphQL fragment `PhotoFacts` reads beside the file. Only VIDEO is not a photograph. */
export type PhotoFacts = {
	readonly type?: string | null;
	readonly externalReference?: string | null;
	readonly metadata?: readonly MetadataRow[] | null;
};

export function photoValue(photo: Pick<PhotoFacts, "metadata">, key: string): string | undefined {
	return photo.metadata?.find((row) => row.key === key)?.value.trim() || undefined;
}

/**
 * May this media row be shown? Not when CFM hid it, and not while its upload is unfinished: CFM writes the
 * public metadata right after the upload, so a row with CFM's own reference and no address is one of which
 * nothing is known yet. A row without any of these fields is an older photograph and is shown.
 */
export function isShownPhoto(photo: PhotoFacts): boolean {
	if (photoValue(photo, PHOTO_HIDDEN_KEY)) return false;
	return (
		!photo.externalReference?.startsWith(CFM_UPLOAD_REFERENCE) ||
		photoValue(photo, GALLERY_SOURCE_KEY) !== undefined
	);
}

function previousSources(photo: Pick<PhotoFacts, "metadata">): string[] {
	const value = photoValue(photo, GALLERY_PREVIOUS_SOURCES_KEY);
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

type Photograph = PhotoFacts & { readonly url: string; readonly photo?: string | null };

/** A picture at all: no video, and not the grey "no image" file (`lib/product-image.ts`). */
const isPhotograph = (item: Photograph): boolean =>
	item.type !== "VIDEO" && !isPlaceholderProductImage(item.url) && !isPlaceholderProductImage(item.photo);

/** Every row that may be shown, in gallery order: what an address or a media id is looked up in. */
export function shownPhotos<T extends Photograph>(media: readonly T[] | null | undefined): T[] {
	return (media ?? []).filter((item) => isPhotograph(item) && isShownPhoto(item));
}

/**
 * The photographs of a product as a customer sees them: the rows that may be shown, in gallery order, each
 * photograph once.
 *
 * Two rows are one photograph when one has the address the other has or had before. Both versions are visible
 * for a moment of every exchange (CFM uncovers the new one before it hides the old one, so that the product is
 * never without a picture), and for longer if it stops there; the one that stands first in the gallery is
 * shown. A photograph also keeps the first place any of its versions holds: while the new version waits hidden
 * at the front, the old one, already moved to the end, is still the product's main picture and not its last.
 */
export function productPhotos<T extends Photograph>(media: readonly T[] | null | undefined): T[] {
	const places: { shown?: T }[] = [];
	const byAddress = new Map<string, { shown?: T }>();
	for (const item of media ?? []) {
		if (!isPhotograph(item)) continue;
		const source = photoValue(item, GALLERY_SOURCE_KEY);
		const addresses = [...(source ? [source] : []), ...previousSources(item)];
		let place = addresses.map((address) => byAddress.get(address)).find(Boolean);
		if (!place) places.push((place = {}));
		for (const address of addresses) if (!byAddress.has(address)) byAddress.set(address, place);
		if (!place.shown && isShownPhoto(item)) place.shown = item;
	}
	return places.flatMap(({ shown }) => (shown ? [shown] : []));
}

/**
 * The picture of a cart or an order line: the chosen variant's own photograph, else the product's first. `null`
 * when neither has one to show, and when Saleor no longer answers for the variant: whether the line's
 * ready-made thumbnail may be shown cannot be told then.
 */
export function linePhoto<T extends Photograph>(
	variant:
		| {
				readonly media?: readonly T[] | null;
				readonly product?: { readonly media?: readonly T[] | null } | null;
		  }
		| null
		| undefined,
): T | null {
	return productPhotos(variant?.media)[0] ?? productPhotos(variant?.product?.media)[0] ?? null;
}

/**
 * Photographs by every address CFM knows them under, today's or a previous one. The first row wins: Saleor hands
 * the media in gallery order, and two rows that claim one address are the same photograph. An address some
 * photograph has today is that photograph's, whatever another one used to have.
 *
 * It takes `shownPhotos`, never the raw media: a hidden row has the same address as the one that replaced it.
 */
export function byPhotoAddress<T extends Pick<PhotoFacts, "metadata">>(photos: readonly T[]): Map<string, T> {
	const found = new Map<string, T>();
	const claim = (address: string | undefined, photo: T) => {
		if (address && !found.has(address)) found.set(address, photo);
	};
	for (const photo of photos) claim(photoValue(photo, GALLERY_SOURCE_KEY), photo);
	for (const photo of photos) for (const address of previousSources(photo)) claim(address, photo);
	return found;
}
