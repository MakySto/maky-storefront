import {
	classifyLinkUrl,
	isLexicalDocument,
	readRelationshipSlug,
	type LexicalDocument,
	validateLexicalDocument,
} from "./lexical";
import { isMarketCode } from "./markets";
import { CMS_MEDIA_BASE_URL } from "@/config/cms-media";

/**
 * The seven Page block types of provider contract v2, and the parsers that admit them.
 *
 * Split out of `page-schema.ts` because that file's job is the envelope — four outcomes,
 * one document, the fail-closed rule — and seven block shapes would bury it.
 *
 * ## The rule every parser here obeys
 *
 * Required content missing fails the block, exactly as an unsupported `blockType` does.
 * What a failed block costs is the page parser's decision, not this file's: an editorial
 * page renders without it, a legal page is rejected whole (pages contract v3 §1,
 * `page-schema.ts`). The required set is the provider's, not ours
 * (`__fixtures__/provider-v2/README.md`):
 *
 *   hero        heading
 *   richText    content
 *   image       media
 *   gallery     at least two items[].media
 *   cta         heading, at least one link
 *   faq         at least one question with an answer
 *   mediaText   content, media, mediaPosition
 *
 * Optional content missing means render without it. The distinction matters because the
 * two failures look identical from the outside and are opposite in kind: a page missing
 * an optional caption is fine, and a page missing its heading is a page nobody proofread.
 *
 * ## Lexical lives in three places now, not one
 *
 * `richText.content`, `faq.items[].answer` and `mediaText.content` are all Lexical
 * documents and all three run the same validation. Forgetting one would leave a hole
 * exactly where validation is supposed to be total — an unsupported node inside an FAQ
 * answer would render as a silently truncated answer instead of a skipped block.
 */

/** Fields every block carries, whatever its type. */
export interface CmsBlockCommon {
	readonly id: string | null;
	readonly anchorId: string | null;
	readonly blockName: string | null;
	readonly markets: readonly string[] | null;
}

/** An upload populated at `depth=1`. Only the parts the storefront renders. */
export interface CmsMedia {
	readonly id: string;
	readonly url: string;
	/** Required by the contract. A media object without it fails its block. */
	readonly alt: string;
	readonly width: number | null;
	readonly height: number | null;
	readonly mimeType: string;
	/** Generated variants, by name — `thumbnail`, `card`, `content`, `hero`, `og`. */
	readonly sizes: Readonly<Record<string, { readonly url: string; readonly width: number | null }>>;
	/**
	 * The editor's focal point, in percent of the width and height (pages contract v3 §2).
	 * Always a number from 0 to 100: missing or invalid is the centre, 50.
	 */
	readonly focalX: number;
	readonly focalY: number;
}

/** The centre of the picture — what a missing or invalid focal value means. */
const FOCAL_CENTRE = 50;

/**
 * One focal coordinate. The contract (`pages-content.md` §2) makes a missing or invalid value
 * the centre, so this never fails the media — a bad focal point is a presentation detail,
 * not a reason to drop a picture.
 */
function readFocal(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) return FOCAL_CENTRE;
	return Math.round(value * 100) / 100;
}

export interface CmsFocalPoint {
	readonly focalX: number;
	readonly focalY: number;
}

/**
 * Where to crop a picture in this one placement, on a wide screen and on a phone, when the editor set it there
 * (`focalPoint: { desktop: { x, y }, mobile: { x, y } }` on an `image` or `hero` block). The picture's own focal
 * point serves every placement at once, and a wide banner and a narrow phone keep different parts of it.
 */
export interface CmsPlacementFocal {
	readonly desktop: CmsFocalPoint | null;
	readonly mobile: CmsFocalPoint | null;
}

/** Optional like the focal point of a picture: missing, half filled in or wrong means "use the picture's own". */
function readPlacementFocal(value: unknown): CmsPlacementFocal | undefined {
	if (!isRecord(value)) return undefined;
	const valid = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 100;
	const point = (raw: unknown): CmsFocalPoint | null =>
		isRecord(raw) && valid(raw.x) && valid(raw.y)
			? { focalX: readFocal(raw.x), focalY: readFocal(raw.y) }
			: null;
	const focal = { desktop: point(value.desktop), mobile: point(value.mobile) };
	return focal.desktop || focal.mobile ? focal : undefined;
}

/**
 * `object-position` for a CMS picture cropped with `object-fit: cover`, so the crop keeps
 * what the editor marked as the subject: `<focalX>% <focalY>%`.
 */
export function cmsMediaObjectPosition(media: CmsFocalPoint): string {
	return `${media.focalX}% ${media.focalY}%`;
}

/**
 * Where a block-level link points.
 *
 * `none` is a first-class outcome, not an error. The contract is explicit that a
 * page/post link whose relationship target is null or absent must NOT produce a guessed
 * route, and that its label may render as non-interactive text. Modelling that as a
 * variant rather than a null href means the renderer has to decide what to do about it.
 *
 * Route derivation deliberately does NOT happen here: the market prefix depends on the
 * channel, which the parser has no business knowing. The parser says where the link
 * points; the renderer says what that is in this market.
 */
export type CmsLinkTarget =
	| { readonly kind: "external"; readonly url: string }
	| {
			readonly kind: "internal";
			readonly collection: "pages" | "posts";
			readonly slug: string;
	  }
	| {
			readonly kind: "none";
			readonly degradation?: {
				readonly kind: "relative-url";
				readonly value: string;
			};
	  };

export interface CmsBlockLink {
	readonly label: string;
	readonly target: CmsLinkTarget;
	readonly newTab: boolean;
	readonly appearance: "primary" | "secondary";
	readonly id: string | null;
}

export interface CmsHeroBlock extends CmsBlockCommon {
	readonly blockType: "hero";
	readonly heading: string;
	readonly subheading: string | null;
	readonly media: CmsMedia | null;
	readonly focal?: CmsPlacementFocal;
	readonly links: readonly CmsBlockLink[];
}

export interface CmsRichTextBlock extends CmsBlockCommon {
	readonly blockType: "richText";
	readonly content: LexicalDocument;
}

export interface CmsImageBlock extends CmsBlockCommon {
	readonly blockType: "image";
	readonly media: CmsMedia;
	readonly focal?: CmsPlacementFocal;
	readonly caption: string | null;
}

export interface CmsGalleryItem {
	readonly id: string | null;
	readonly media: CmsMedia;
	readonly caption: string | null;
}

export interface CmsGalleryBlock extends CmsBlockCommon {
	readonly blockType: "gallery";
	readonly items: readonly CmsGalleryItem[];
}

export interface CmsCtaBlock extends CmsBlockCommon {
	readonly blockType: "cta";
	readonly heading: string;
	readonly text: string | null;
	readonly links: readonly CmsBlockLink[];
}

export interface CmsFaqItem {
	readonly id: string | null;
	readonly question: string;
	readonly answer: LexicalDocument;
}

export interface CmsFaqBlock extends CmsBlockCommon {
	readonly blockType: "faq";
	readonly heading: string | null;
	readonly items: readonly CmsFaqItem[];
}

export interface CmsMediaTextBlock extends CmsBlockCommon {
	readonly blockType: "mediaText";
	readonly heading: string | null;
	readonly content: LexicalDocument;
	readonly media: CmsMedia;
	/** Exact provider enum; anything else rejects the candidate before rendering. */
	readonly mediaPosition: "left" | "right";
	readonly links: readonly CmsBlockLink[];
}

export type CmsBlock =
	| CmsHeroBlock
	| CmsRichTextBlock
	| CmsImageBlock
	| CmsGalleryBlock
	| CmsCtaBlock
	| CmsFaqBlock
	| CmsMediaTextBlock;

/**
 * The block types this storefront renders, in the contract's own order.
 *
 * A `blockType` outside this set fails its block. The set is exported so a
 * test can assert the renderer has a case for every member — the two drifting apart is
 * the silent-partial-render failure this pilot exists to prevent, and a comment asking
 * two files to stay in sync would not survive contact with an eighth block.
 */
export const SUPPORTED_BLOCK_TYPES = [
	"hero",
	"richText",
	"image",
	"gallery",
	"cta",
	"faq",
	"mediaText",
] as const;

export type SupportedBlockType = (typeof SUPPORTED_BLOCK_TYPES)[number];

export function isSupportedBlockType(value: unknown): value is SupportedBlockType {
	return typeof value === "string" && (SUPPORTED_BLOCK_TYPES as readonly string[]).includes(value);
}

export type BlockFailure = {
	readonly ok: false;
	readonly reason: string;
	readonly blockType?: string;
	readonly nodeType?: string;
};

export interface CmsBlockWarning {
	readonly code: "hero-media-omitted";
	readonly reason: string;
}

type BlockResult =
	| {
			readonly ok: true;
			readonly block: CmsBlock;
			readonly warnings?: readonly CmsBlockWarning[];
	  }
	| BlockFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

type OptionalPositiveInteger = { readonly ok: true; readonly value: number | null } | { readonly ok: false };

function readOptionalPositiveInteger(value: unknown): OptionalPositiveInteger {
	if (value === undefined || value === null) return { ok: true, value: null };
	if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) return { ok: false };
	return { ok: true, value };
}

/** `null`/`[]` means all markets; every non-empty entry must be a provider enum. */
function parseMarkets(value: unknown): { ok: true; markets: readonly string[] | null } | { ok: false } {
	if (value === null || value === undefined) return { ok: true, markets: null };
	if (!Array.isArray(value) || !value.every(isMarketCode)) return { ok: false };
	return { ok: true, markets: value };
}

export type BlockMarketsResult =
	| { readonly ok: true; readonly markets: readonly string[] | null }
	| BlockFailure;

/** Read only the field needed to market-filter a block before content validation. */
export function readBlockMarkets(value: unknown, index: number): BlockMarketsResult {
	const at = `layout[${index}]`;
	if (!isRecord(value)) return { ok: false, reason: `${at} is not an object` };
	const markets = parseMarkets(value.markets);
	if (!markets.ok)
		return {
			ok: false,
			reason: `${at}.markets contains an unsupported market`,
		};
	return { ok: true, markets: markets.markets };
}

function readCommon(value: Record<string, unknown>): { ok: true; common: CmsBlockCommon } | { ok: false } {
	const markets = parseMarkets(value.markets);
	if (!markets.ok) return { ok: false };
	return {
		ok: true,
		common: {
			id: optionalString(value.id),
			anchorId: optionalString(value.anchorId),
			blockName: optionalString(value.blockName),
			markets: markets.markets,
		},
	};
}

/**
 * A populated upload admitted by the V2 media contract.
 *
 * The canonical request uses `depth=1`, so only null/missing is absence. A bare id or
 * another non-object value means the relationship was not populated as promised and must
 * reject the candidate. Public block media is restricted to the provider CDN origin and
 * provider-admitted image MIME types that `next/image` can render safely.
 */
const CMS_MEDIA_BASE = new URL(CMS_MEDIA_BASE_URL);
const SUPPORTED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
	"image/avif",
	"image/jpeg",
	"image/png",
	"image/webp",
]);

function readCmsMediaUrl(value: unknown): string | null {
	const raw = optionalString(value)?.trim();
	if (!raw) return null;
	try {
		const url = new URL(raw);
		if (
			url.origin !== CMS_MEDIA_BASE.origin ||
			url.username !== "" ||
			url.password !== "" ||
			!url.pathname.startsWith(CMS_MEDIA_BASE.pathname) ||
			url.pathname.length <= CMS_MEDIA_BASE.pathname.length
		) {
			return null;
		}
		return raw;
	} catch {
		return null;
	}
}

export type MediaResult =
	| { readonly kind: "absent" }
	| {
			readonly kind: "unusable";
			readonly code:
				| "relationship-not-populated"
				| "missing-id"
				| "missing-alt"
				| "unapproved-url"
				| "invalid-mime"
				| "unsupported-mime"
				| "invalid-dimensions"
				| "invalid-size-dimensions";
			readonly why: string;
	  }
	| { readonly kind: "ok"; readonly media: CmsMedia };

export function readMedia(value: unknown): MediaResult {
	if (value === null || value === undefined) return { kind: "absent" };
	if (!isRecord(value)) {
		return {
			kind: "unusable",
			code: "relationship-not-populated",
			why: "media relationship is not populated",
		};
	}

	const id = optionalString(value.id)?.trim() ?? null;
	const url = readCmsMediaUrl(value.url);
	const alt = optionalString(value.alt)?.trim() ?? null;
	const rawMimeType = optionalString(value.mimeType)?.trim() ?? null;
	const mimeType = rawMimeType?.toLowerCase() ?? null;
	if (!id) return { kind: "unusable", code: "missing-id", why: "media has no id" };
	if (!alt) return { kind: "unusable", code: "missing-alt", why: "media has no alt text" };
	if (!url)
		return {
			kind: "unusable",
			code: "unapproved-url",
			why: "media url is outside the approved CDN origin",
		};

	const width = readOptionalPositiveInteger(value.width);
	const height = readOptionalPositiveInteger(value.height);
	if (!width.ok || !height.ok) {
		return {
			kind: "unusable",
			code: "invalid-dimensions",
			why: "media dimensions are not positive integers",
		};
	}

	const sizes: Record<string, { url: string; width: number | null }> = {};
	if (isRecord(value.sizes)) {
		for (const [name, raw] of Object.entries(value.sizes)) {
			if (!isRecord(raw)) continue;
			const sizeUrl = readCmsMediaUrl(raw.url);
			if (!sizeUrl) continue;
			const sizeWidth = readOptionalPositiveInteger(raw.width);
			const sizeHeight = readOptionalPositiveInteger(raw.height);
			if (!sizeWidth.ok || !sizeHeight.ok) {
				return {
					kind: "unusable",
					code: "invalid-size-dimensions",
					why: `media size ${name} dimensions are not positive integers`,
				};
			}
			sizes[name] = { url: sizeUrl, width: sizeWidth.value };
		}
	}

	// This set mirrors PublicMedia.mimeTypes in provider contract v2. Keep this after
	// structural validation so fail-soft optional media cannot mask a malformed object.
	if (!mimeType) {
		return {
			kind: "unusable",
			code: "invalid-mime",
			why: "media mimeType is missing or malformed",
		};
	}
	if (!SUPPORTED_IMAGE_MIME_TYPES.has(mimeType)) {
		const diagnosticMimeType = mimeType.length > 80 ? `${mimeType.slice(0, 79)}…` : mimeType;
		return {
			kind: "unusable",
			code: "unsupported-mime",
			why: `media mimeType ${JSON.stringify(
				diagnosticMimeType,
			)} is not admitted by the provider image contract`,
		};
	}

	return {
		kind: "ok",
		media: {
			id,
			url,
			alt,
			width: width.value,
			height: height.value,
			mimeType,
			sizes,
			focalX: readFocal(value.focalX),
			focalY: readFocal(value.focalY),
		},
	};
}

/**
 * Parse one block-level link without silently repairing malformed published content.
 *
 * A null/missing target, a supported Page/Post without a route and a harmless local URL
 * may degrade to inert text. Unknown enums, malformed wrappers and unsafe custom URLs
 * still reject the complete candidate.
 */
type BlockLinkRead =
	| { readonly ok: true; readonly link: CmsBlockLink }
	| { readonly ok: false; readonly reason: string };

function readBlockLink(value: unknown): BlockLinkRead {
	if (!isRecord(value)) return { ok: false, reason: "link is not an object" };

	const label = optionalString(value.label)?.trim() ?? null;
	if (!label) return { ok: false, reason: "link has no label" };
	if (
		value.appearance !== undefined &&
		value.appearance !== null &&
		value.appearance !== "primary" &&
		value.appearance !== "secondary"
	) {
		return { ok: false, reason: "link appearance is not primary or secondary" };
	}
	if (value.newTab !== undefined && value.newTab !== null && typeof value.newTab !== "boolean") {
		return { ok: false, reason: "link newTab is not a boolean" };
	}

	const appearance = value.appearance === "secondary" ? "secondary" : "primary";
	const newTab = value.newTab === true;
	const id = optionalString(value.id);
	let target: CmsLinkTarget;

	if (value.type === "custom") {
		const classified = classifyLinkUrl(value.url);
		if (classified.kind === "invalid") {
			return { ok: false, reason: "custom link url is not allowed" };
		}
		target =
			classified.kind === "href"
				? { kind: "external", url: classified.url }
				: { kind: "none", degradation: { kind: "relative-url", value: classified.url } };
	} else if (value.type === "reference") {
		const reference = value.reference;
		if (reference === undefined || reference === null) {
			target = { kind: "none" };
		} else {
			if (!isRecord(reference)) {
				return {
					ok: false,
					reason: "link reference is a malformed relationship wrapper",
				};
			}
			const collection = reference.relationTo;
			if (collection !== "pages" && collection !== "posts") {
				return {
					ok: false,
					reason: "link relationTo is outside the consumer contract",
				};
			}
			const doc = reference.value;
			if (doc === undefined || doc === null) {
				target = { kind: "none" };
			} else {
				if (!isRecord(doc)) {
					return {
						ok: false,
						reason: "link target is not populated at depth=1",
					};
				}
				const slug = readRelationshipSlug(doc.slug);
				if (!slug) return { ok: false, reason: "populated link target has no slug" };
				target = { kind: "internal", collection, slug };
			}
		}
	} else {
		return { ok: false, reason: "link type is not custom or reference" };
	}

	return { ok: true, link: { label, target, newTab, appearance, id } };
}

function readLinks(
	value: unknown,
):
	| { readonly ok: true; readonly links: readonly CmsBlockLink[] }
	| { readonly ok: false; readonly reason: string } {
	if (value === undefined || value === null) return { ok: true, links: [] };
	if (!Array.isArray(value)) return { ok: false, reason: "links is not an array" };
	const links: CmsBlockLink[] = [];
	for (const [index, entry] of value.entries()) {
		const result = readBlockLink(entry);
		if (!result.ok) return { ok: false, reason: `links[${index}] ${result.reason}` };
		links.push(result.link);
	}
	return { ok: true, links };
}

/** Validate one Lexical document, wherever it sits. Returns a failure or `null`. */
function checkLexical(value: unknown, where: string): BlockFailure | null {
	if (!isLexicalDocument(value)) {
		return { ok: false, reason: `${where} is not a Lexical document` };
	}
	const validation = validateLexicalDocument(value);
	if (!validation.ok) {
		return {
			ok: false,
			reason: `${where}: ${validation.reason}`,
			...(validation.nodeType ? { nodeType: validation.nodeType } : {}),
		};
	}
	return null;
}

/**
 * Parse one block, or explain why it cannot be rendered.
 *
 * The dispatch below is exhaustive over `SupportedBlockType` and ends in a `never`
 * assignment, so adding an eighth block type to the contract fails the build here rather
 * than silently falling through to a default that renders nothing.
 */
export function parseBlock(value: unknown, index: number): BlockResult {
	const at = `layout[${index}]`;
	if (!isRecord(value)) return { ok: false, reason: `${at} is not an object` };

	const blockType = value.blockType;
	if (typeof blockType !== "string" || blockType.length === 0) {
		return { ok: false, reason: `${at} has no blockType` };
	}

	// An unsupported block type fails the block, named, so the page parser can skip it with a
	// diagnostic (editorial) or refuse the document (legal).
	if (!isSupportedBlockType(blockType)) {
		return {
			ok: false,
			reason: `${at} has unsupported blockType ${blockType}`,
			blockType,
		};
	}

	const common = readCommon(value);
	if (!common.ok) return { ok: false, reason: `${at}.markets is not null or string[]` };
	const base = common.common;

	switch (blockType) {
		case "hero": {
			const heading = optionalString(value.heading);
			if (!heading) return { ok: false, reason: `${at} hero has no heading` };
			const heroMedia = readMedia(value.media);
			if (heroMedia.kind === "unusable" && heroMedia.code !== "unsupported-mime") {
				return { ok: false, reason: `${at} hero ${heroMedia.why}` };
			}
			const heroLinks = readLinks(value.links);
			if (!heroLinks.ok) {
				return {
					ok: false,
					reason: `${at} hero has invalid ${heroLinks.reason}`,
				};
			}
			return {
				ok: true,
				block: {
					...base,
					blockType: "hero",
					heading,
					subheading: optionalString(value.subheading),
					media: heroMedia.kind === "ok" ? heroMedia.media : null,
					focal: readPlacementFocal(value.focalPoint),
					links: heroLinks.links,
				},
				...(heroMedia.kind === "unusable"
					? {
							warnings: [
								{
									code: "hero-media-omitted" as const,
									reason: `${at} hero ${heroMedia.why}; optional media omitted`,
								},
							],
						}
					: {}),
			};
		}

		case "richText": {
			const failure = checkLexical(value.content, `${at} richText content`);
			if (failure) return failure;
			return {
				ok: true,
				block: {
					...base,
					blockType: "richText",
					content: value.content as LexicalDocument,
				},
			};
		}

		case "image": {
			const media = readMedia(value.media);
			if (media.kind !== "ok") {
				return {
					ok: false,
					reason: `${at} image ${media.kind === "unusable" ? media.why : "has no media"}`,
				};
			}
			return {
				ok: true,
				block: {
					...base,
					blockType: "image",
					media: media.media,
					focal: readPlacementFocal(value.focalPoint),
					caption: optionalString(value.caption),
				},
			};
		}

		case "gallery": {
			if (!Array.isArray(value.items)) return { ok: false, reason: `${at} gallery has no items` };
			const items: CmsGalleryItem[] = [];
			for (const entry of value.items) {
				if (!isRecord(entry)) return { ok: false, reason: `${at} gallery item is not an object` };
				const media = readMedia(entry.media);
				if (media.kind !== "ok") {
					const why = media.kind === "unusable" ? media.why : "has no media";
					return { ok: false, reason: `${at} gallery item ${why}` };
				}
				items.push({
					id: optionalString(entry.id),
					media: media.media,
					caption: optionalString(entry.caption),
				});
			}
			// The contract's required content is "at least two". A one-image gallery is a
			// shape the provider schema forbids, so its arrival means something upstream is
			// wrong rather than that an editor made a choice.
			if (items.length < 2) return { ok: false, reason: `${at} gallery needs at least two items` };
			return { ok: true, block: { ...base, blockType: "gallery", items } };
		}

		case "cta": {
			const heading = optionalString(value.heading);
			if (!heading) return { ok: false, reason: `${at} cta has no heading` };
			const ctaLinks = readLinks(value.links);
			if (!ctaLinks.ok) {
				return {
					ok: false,
					reason: `${at} cta has invalid ${ctaLinks.reason}`,
				};
			}
			if (ctaLinks.links.length === 0) return { ok: false, reason: `${at} cta has no links` };
			return {
				ok: true,
				block: {
					...base,
					blockType: "cta",
					heading,
					text: optionalString(value.text),
					links: ctaLinks.links,
				},
			};
		}

		case "faq": {
			if (!Array.isArray(value.items)) return { ok: false, reason: `${at} faq has no items` };
			const items: CmsFaqItem[] = [];
			for (const [i, entry] of value.items.entries()) {
				if (!isRecord(entry)) return { ok: false, reason: `${at} faq item is not an object` };
				const question = optionalString(entry.question);
				if (!question) return { ok: false, reason: `${at} faq item ${i} has no question` };
				const failure = checkLexical(entry.answer, `${at} faq item ${i} answer`);
				if (failure) return failure;
				items.push({
					id: optionalString(entry.id),
					question,
					answer: entry.answer as LexicalDocument,
				});
			}
			if (items.length === 0) return { ok: false, reason: `${at} faq has no items` };
			return {
				ok: true,
				block: {
					...base,
					blockType: "faq",
					heading: optionalString(value.heading),
					items,
				},
			};
		}

		case "mediaText": {
			const failure = checkLexical(value.content, `${at} mediaText content`);
			if (failure) return failure;
			const media = readMedia(value.media);
			if (media.kind !== "ok") {
				const why = media.kind === "unusable" ? media.why : "has no media";
				return { ok: false, reason: `${at} mediaText ${why}` };
			}
			if (value.mediaPosition !== "left" && value.mediaPosition !== "right") {
				return {
					ok: false,
					reason: `${at} mediaText has invalid mediaPosition`,
				};
			}
			const mediaTextLinks = readLinks(value.links);
			if (!mediaTextLinks.ok) {
				return {
					ok: false,
					reason: `${at} mediaText has invalid ${mediaTextLinks.reason}`,
				};
			}
			return {
				ok: true,
				block: {
					...base,
					blockType: "mediaText",
					heading: optionalString(value.heading),
					content: value.content as LexicalDocument,
					media: media.media,
					mediaPosition: value.mediaPosition,
					links: mediaTextLinks.links,
				},
			};
		}

		default: {
			const exhaustive: never = blockType;
			return {
				ok: false,
				reason: `${at} has unhandled blockType ${String(exhaustive)}`,
			};
		}
	}
}
