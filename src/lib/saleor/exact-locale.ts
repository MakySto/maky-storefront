import { DEFAULT_LOCALE } from "@/config/locale";
import { localizedPhotoAlt } from "@/lib/photo-alt";
import { productPhotos, type PhotoFacts } from "@/lib/product-photos";

export const SOURCE_LOCALE = DEFAULT_LOCALE;

type Translation = {
	name?: string | null;
	slug?: string | null;
	description?: string | null;
	seoTitle?: string | null;
	seoDescription?: string | null;
	title?: string | null;
};

type TranslatableNamed = {
	name?: string | null;
	slug?: string | null;
	translation?: Translation | null;
};

type ProductAttribute = {
	attribute: TranslatableNamed & { externalReference?: string | null; inputType?: string | null };
	values: readonly (TranslatableNamed & { value?: string | null })[];
};

type LocalizableMedia = PhotoFacts & { readonly url: string; readonly alt?: string | null };

type ProductLike = TranslatableNamed & {
	description?: string | null;
	seoTitle?: string | null;
	seoDescription?: string | null;
	category?: TranslatableNamed | null;
	attributes?: readonly ProductAttribute[] | null;
	media?: readonly LocalizableMedia[] | null;
	/** The listings' alias of `media`. */
	cardMedia?: readonly LocalizableMedia[] | null;
	variants?:
		| readonly {
				media?: readonly LocalizableMedia[] | null;
				selectionAttributes?: readonly ProductAttribute[] | null;
				nonSelectionAttributes?: readonly ProductAttribute[] | null;
		  }[]
		| null;
};

type CategoryLike = TranslatableNamed & {
	description?: string | null;
	seoTitle?: string | null;
	seoDescription?: string | null;
};

type MenuItemLike = {
	name: string;
	translation?: Translation | null;
	category?: TranslatableNamed | null;
	collection?: TranslatableNamed | null;
	page?: { title: string; slug: string; translation?: Translation | null } | null;
	children?: readonly MenuItemLike[] | null;
};

const required = (value: string | null | undefined): value is string =>
	typeof value === "string" && value.trim().length > 0;

/**
 * COMMERCE-2 exact-locale contract v2: every field a foreign product must carry in ITS
 * market's own language code. Missing, null, empty or whitespace — any one of them and the
 * product does not exist in that market. v1 let `seoTitle` fall back to the translated
 * name and `slug` to the base slug; v2 requires both, because the translated slug IS the
 * product's public URL abroad and the title is what a search engine lists.
 *
 * The Slovak market is not a translation and is not held to this: it reads the base row.
 */
export const PRODUCT_TRANSLATION_REQUIRED_FIELDS = [
	"name",
	"description",
	"seoTitle",
	"seoDescription",
	"slug",
] as const;

/**
 * A translated product slug is a URL path segment. Lower-case ASCII letters and digits in
 * hyphen-separated runs — what CFM's writer produces (checked on the live CS/DE rows,
 * 2026-09-18) and what a link can carry unencoded. Anything else is refused rather than
 * percent-encoded into a URL nobody meant to publish.
 */
export const TRANSLATED_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const validTranslatedSlug = (value: string | null | undefined): value is string =>
	required(value) && TRANSLATED_SLUG_PATTERN.test(value);

export function isSourceLocale(locale: string): boolean {
	return locale === SOURCE_LOCALE;
}

function localizeNamed<T extends TranslatableNamed>(resource: T, locale: string): T | null {
	if (isSourceLocale(locale)) {
		return required(resource.name) ? resource : null;
	}

	const translation = resource.translation;
	if (!translation || !required(translation.name)) return null;

	return {
		...resource,
		name: translation.name,
		// A localized slug is preferred, but a base slug is explicitly allowed as
		// a URL fallback. It is never used as visible content.
		...(required(translation.slug) ? { slug: translation.slug } : {}),
	};
}

export function resolveExactLocaleCategorySummary<T extends TranslatableNamed>(
	category: T | null | undefined,
	locale: string,
): T | null {
	return category ? localizeNamed(category, locale) : null;
}

function localizeAttribute(attribute: ProductAttribute, locale: string): ProductAttribute | null {
	if (isSourceLocale(locale)) return attribute;

	const localizedAttribute = localizeNamed(attribute.attribute, locale);
	if (!localizedAttribute) return null;

	const localizedValues = attribute.values.map((value) => localizeNamed(value, locale));
	if (localizedValues.some((value) => value === null)) return null;

	return {
		...attribute,
		attribute: localizedAttribute,
		values: localizedValues as ProductAttribute["values"],
	};
}

/**
 * Foreign-market alt for a gallery: the translated name on the main photo, and on the others the name plus the
 * photo's description from CFM's dictionary (`src/lib/photo-alt`). The Slovak alt is read for its tail only and is
 * never shown; what the dictionary does not know becomes `name – <photo word> N`, and a language without a
 * dictionary entry keeps the empty alt.
 *
 * The place of a photo is its place among the ones that are shown, as in CFM's own gallery: a photo CFM has
 * hidden does not take the product's name from the one that is the main photo.
 */
function localizedMedia<T extends LocalizableMedia>(
	media: readonly T[] | null | undefined,
	productName: string,
	locale: string,
): readonly T[] | null | undefined {
	if (!media) return media;
	const shown = productPhotos(media);
	return media.map((item, index) => {
		const place = shown.indexOf(item);
		return {
			...item,
			alt: localizedPhotoAlt(item.alt, productName, place < 0 ? index : place, locale) ?? "",
		};
	});
}

/**
 * The only boundary allowed to expose Saleor product copy to a route.
 *
 * Foreign routes require one exact translation — in the market's own language code, so
 * `DE_AT` in Austria and `EN_CA` in Canada — carrying all five fields of
 * `PRODUCT_TRANSLATION_REQUIRED_FIELDS`. Nothing in this function falls back to the Slovak
 * base row, and nothing falls back from one translated field to another. Incomplete
 * translated attributes make the product ineligible too, preventing a translated heading
 * above a Slovak specification table.
 */
export function resolveExactLocaleProduct<T extends ProductLike>(
	product: T | null | undefined,
	locale: string,
): T | null {
	if (!product || !required(product.name) || !required(product.slug)) return null;
	if (isSourceLocale(locale)) return product;

	const translation = product.translation;
	if (
		!translation ||
		!required(translation.name) ||
		!required(translation.description) ||
		!required(translation.seoTitle) ||
		!required(translation.seoDescription) ||
		!validTranslatedSlug(translation.slug)
	) {
		return null;
	}
	const localizedName = translation.name;

	const category = product.category ? localizeNamed(product.category, locale) : null;
	if (product.category && !category) return null;

	const attributes = (product.attributes ?? []).map((attribute) => localizeAttribute(attribute, locale));
	if (attributes.some((attribute) => attribute === null)) return null;

	const variants = (product.variants ?? []).map((variant) => {
		const selectionAttributes = (variant.selectionAttributes ?? []).map((attribute) =>
			localizeAttribute(attribute, locale),
		);
		const nonSelectionAttributes = (variant.nonSelectionAttributes ?? []).map((attribute) =>
			localizeAttribute(attribute, locale),
		);
		if (
			selectionAttributes.some((attribute) => attribute === null) ||
			nonSelectionAttributes.some((attribute) => attribute === null)
		) {
			return null;
		}
		return {
			...variant,
			media: localizedMedia(variant.media, localizedName, locale),
			selectionAttributes: selectionAttributes as ProductAttribute[],
			nonSelectionAttributes: nonSelectionAttributes as ProductAttribute[],
		};
	});
	if (variants.some((variant) => variant === null)) return null;

	return {
		...product,
		name: localizedName,
		slug: translation.slug,
		description: translation.description,
		seoTitle: translation.seoTitle,
		seoDescription: translation.seoDescription,
		category,
		attributes: attributes as ProductAttribute[],
		...(product.media ? { media: localizedMedia(product.media, localizedName, locale) } : {}),
		...(product.cardMedia ? { cardMedia: localizedMedia(product.cardMedia, localizedName, locale) } : {}),
		variants: variants as NonNullable<T["variants"]>,
	} as T;
}

export function resolveExactLocaleProducts<T extends ProductLike>(
	products: readonly T[],
	locale: string,
): { products: T[]; dropped: number } {
	const localized = products
		.map((product) => resolveExactLocaleProduct(product, locale))
		.filter((product): product is T => product !== null);
	return { products: localized, dropped: products.length - localized.length };
}

function resolveExactLocaleTaxonomy<T extends CategoryLike>(
	resource: T | null | undefined,
	locale: string,
): T | null {
	if (!resource || !required(resource.name) || !required(resource.slug)) return null;
	if (isSourceLocale(locale)) return resource;

	const translation = resource.translation;
	if (
		!translation ||
		!required(translation.name) ||
		!required(translation.description) ||
		!required(translation.seoTitle) ||
		!required(translation.seoDescription)
	) {
		return null;
	}

	return {
		...resource,
		name: translation.name,
		slug: required(translation.slug) ? translation.slug : resource.slug,
		description: translation.description,
		seoTitle: translation.seoTitle,
		seoDescription: translation.seoDescription,
	};
}

export function resolveExactLocaleCategory<T extends CategoryLike>(
	category: T | null | undefined,
	locale: string,
): T | null {
	return resolveExactLocaleTaxonomy(category, locale);
}

export function resolveExactLocaleCollection<T extends CategoryLike>(
	collection: T | null | undefined,
	locale: string,
): T | null {
	return resolveExactLocaleTaxonomy(collection, locale);
}

function resolveMenuItem<T extends MenuItemLike>(item: T, locale: string): T | null {
	if (isSourceLocale(locale)) return required(item.name) ? item : null;
	if (!item.translation || !required(item.translation.name)) return null;

	const category = item.category ? localizeNamed(item.category, locale) : null;
	const collection = item.collection ? localizeNamed(item.collection, locale) : null;
	const page = item.page
		? item.page.translation && required(item.page.translation.title)
			? {
					...item.page,
					title: item.page.translation.title,
					slug: required(item.page.translation.slug) ? item.page.translation.slug : item.page.slug,
				}
			: null
		: null;

	if ((item.category && !category) || (item.collection && !collection) || (item.page && !page)) return null;

	const children = (item.children ?? [])
		.map((child) => resolveMenuItem(child, locale))
		.filter((child): child is MenuItemLike => child !== null);

	return {
		...item,
		name: item.translation.name,
		category,
		collection,
		page,
		children,
	} as T;
}

export function resolveExactLocaleMenu<T extends MenuItemLike>(items: readonly T[], locale: string): T[] {
	return items.map((item) => resolveMenuItem(item, locale)).filter((item): item is T => item !== null);
}
