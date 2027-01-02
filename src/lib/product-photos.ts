import { isPlaceholderProductImage } from "@/lib/product-image";

/**
 * Which photographs of a product may be shown, and once each (CFM's `PRODUCT_PHOTO_V1`, §3, §6 and §8 A).
 *
 * CFM never deletes a photograph it replaces: the old file's addresses have to keep answering. The old media
 * row stays in Saleor and is marked hidden, and the new one is uploaded hidden and shown once it is ready. So
 * a gallery as Saleor returns it also holds rows nobody may see, and not always at its end: the very first
 * photograph of a product is uploaded hidden, and the order can be changed by hand in Saleor, which does not mark
 * a hidden row. (CFM's own exchange uncovers a photograph before it moves it to the front; until revision
 * 72d22fc7 it was the other way round.) That is why nothing in this shop asks Saleor for `thumbnail`: it is the
 * file of the first row whatever its state, and it carries nothing by which its state could be told. Every
 * surface reads `media` with `...PhotoFacts` and goes through `productPhotos` before it takes the first, the
 * second or the main photograph, and before an address is matched. `src/graphql/photo-facts.test.ts` refuses a
 * query that does not.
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

type Photograph = PhotoFacts & {
	readonly id?: string | null;
	readonly url: string;
	readonly photo?: string | null;
};

/** A picture at all: no video, and not the grey "no image" file (`lib/product-image.ts`). */
const isPhotograph = (item: Photograph): boolean =>
	item.type !== "VIDEO" && !isPlaceholderProductImage(item.url) && !isPlaceholderProductImage(item.photo);

/** Every row that may be shown, in gallery order: what an address or a media id is looked up in. */
export function shownPhotos<T extends Photograph>(media: readonly T[] | null | undefined): T[] {
	return (media ?? []).filter((item) => isPhotograph(item) && isShownPhoto(item));
}

/** One photograph of the product: every row that is a version of it, and the one that is shown, if any may be. */
type Place<T> = { rows: T[]; shown?: T };

function places<T extends Photograph>(media: readonly T[] | null | undefined): Place<T>[] {
	const found: Place<T>[] = [];
	const byAddress = new Map<string, Place<T>>();
	for (const item of media ?? []) {
		if (!isPhotograph(item)) continue;
		const source = photoValue(item, GALLERY_SOURCE_KEY);
		const addresses = [...(source ? [source] : []), ...previousSources(item)];
		let place = addresses.map((address) => byAddress.get(address)).find(Boolean);
		if (!place) found.push((place = { rows: [] }));
		place.rows.push(item);
		for (const address of addresses) if (!byAddress.has(address)) byAddress.set(address, place);
		if (!place.shown && isShownPhoto(item)) place.shown = item;
	}
	return found;
}

const shownOf = <T>(found: readonly Place<T>[]): T[] => found.flatMap(({ shown }) => (shown ? [shown] : []));

/**
 * The photographs of a product as a customer sees them: the rows that may be shown, in gallery order, each
 * photograph once.
 *
 * Two rows are one photograph when one has the address the other has or had before. Both versions are visible
 * for a moment of every exchange (CFM uncovers the new one before it hides the old one, so that the product is
 * never without a picture), and for longer if it stops there; the one that stands first in the gallery is
 * shown. A photograph also keeps the first place any of its versions holds: if the new version waits hidden at
 * the front, the old one, already moved to the end, is still the product's main picture and not its last.
 */
export const productPhotos = <T extends Photograph>(media: readonly T[] | null | undefined): T[] =>
	shownOf(places(media));

/** What a variant's own `media` is read for: which of the product's photographs they are. */
export type VariantMedia = readonly { readonly id?: string | null }[] | null | undefined;

/**
 * The photographs of the product that belong to one variant, in the order of the product's gallery.
 *
 * Saleor answers `variant.media` in the order in which the photographs were assigned, not in the order of the
 * gallery, and a main picture that CFM changes is always assigned last. So its first row says nothing: for the
 * 3 227 variants that held two photographs on 2027-01-02 (2 412 Thule WingBar Edge and 815 Nordrive roof racks) it
 * was the other one, a part instead of the set. Here it only names the photographs, and a photograph whose version the variant
 * still holds was replaced is the variant's own in its new version too: CFM moves the new one to the front before
 * it assigns it, and an exchange that stops there leaves the variant with the old one alone.
 */
export function variantPhotos<T extends Photograph>(
	media: readonly T[] | null | undefined,
	own: VariantMedia,
): T[] {
	const ids = new Set((own ?? []).flatMap(({ id }) => (id ? [id] : [])));
	return shownOf(places(media).filter(({ rows }) => rows.some(({ id }) => id && ids.has(id))));
}

/**
 * The picture of a cart or an order line: the chosen variant's own photograph, else the product's first. `null`
 * when neither has one to show, and when Saleor no longer answers for the variant: whether the line's
 * ready-made thumbnail may be shown cannot be told then.
 */
export function linePhoto<T extends Photograph>(
	variant:
		| {
				readonly media?: VariantMedia;
				readonly product?: { readonly media?: readonly T[] | null } | null;
		  }
		| null
		| undefined,
): T | null {
	const media = variant?.product?.media;
	return variantPhotos(media, variant?.media)[0] ?? productPhotos(media)[0] ?? null;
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
