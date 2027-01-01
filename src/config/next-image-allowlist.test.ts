import { readFileSync } from "node:fs";
import { type IncomingMessage } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants.js";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { defaultConfig } from "next/dist/server/config-shared.js";
import { ImageOptimizerCache } from "next/dist/server/image-optimizer.js";

import { resolveNextConfig } from "../../next.config.js";
import { CMS_MEDIA_BASE_URL } from "@/config/cms-media";
import { readMedia } from "@/lib/cms/blocks";
import { parseEditorJSToHtml } from "@/lib/editorjs";
import { videoPosterSrc, youtubeStillUrl } from "@/lib/video-embed";
import { config as proxyConfig, proxy } from "@/proxy";

const PRODUCTION_IMAGE_URLS = [
	"https://cdn.maky.store/thumbnails/products/example.webp",
	"https://api.maky.store/thumbnail/example/256/",
	"https://cms-media.maky.store/media/example.webp",
] as const;

const PROVIDER_PAGE_IMAGE = JSON.parse(
	readFileSync(
		new URL(
			"../lib/cms/__fixtures__/provider-v2/fixtures/rest/page-image.sk.published.depth-1.json",
			import.meta.url,
		),
		"utf8",
	),
) as { docs: [{ layout: [{ media: unknown }] }] };

const request = {
	headers: { accept: "image/avif,image/webp,image/*,*/*" },
} as IncomingMessage;

let productionConfig: Parameters<typeof ImageOptimizerCache.validateParams>[2];

beforeAll(() => {
	// Resolve the production branch without querying the real PM2 process. Next normally
	// supplies these defaults after loading the config, so reproduce that merge here.
	vi.stubEnv("NODE_ENV", "production");
	const configured = resolveNextConfig(PHASE_PRODUCTION_BUILD, () => 0);
	productionConfig = {
		...defaultConfig,
		...configured,
		images: {
			...defaultConfig.images,
			...(configured.images ?? {}),
		},
	} as unknown as Parameters<typeof ImageOptimizerCache.validateParams>[2];
});

afterAll(() => {
	vi.unstubAllEnvs();
});

describe("next/image production optimizer", () => {
	it("keeps the shared CMS media base canonical and prefix-safe", () => {
		const base = new URL(CMS_MEDIA_BASE_URL);
		expect({
			protocol: base.protocol,
			username: base.username,
			password: base.password,
			port: base.port,
			search: base.search,
			hash: base.hash,
			trailingSlash: base.pathname.endsWith("/"),
		}).toEqual({
			protocol: "https:",
			username: "",
			password: "",
			port: "",
			search: "",
			hash: "",
			trailingSlash: true,
		});
	});

	it.each(PRODUCTION_IMAGE_URLS)("accepts %s through the exact 400 validation path", (url) => {
		const width = String(productionConfig.images.deviceSizes[0] ?? 640);
		const result = ImageOptimizerCache.validateParams(
			request,
			{ url, w: width, q: "75" },
			productionConfig,
			false,
		);

		expect(result).not.toHaveProperty("errorMessage");
	});

	// The widths `/_next/image` URLs used in production in the two days before the wildcard went
	// (nginx, 2026-09-25/26). Seven widths are left since 2027-01-01; an address with one of the others is still
	// out there, in an image search or a page left open, and has to lead to a picture, not to a 400.
	const LOGGED_WIDTHS = [
		"3840",
		"96",
		"750",
		"640",
		"384",
		"828",
		"256",
		"1080",
		"1920",
		"48",
		"2048",
		"1200",
	];

	it.each(LOGGED_WIDTHS)("leads a product thumbnail at the logged width w=%s to a picture", async (w) => {
		const photo = "https://cdn.maky.store/thumbnails/products/n15094-a-01_eca34cd3_thumbnail_4096.jpg";
		const address = (width: string) =>
			`https://maky.store/_next/image?url=${encodeURIComponent(photo)}&w=${width}&q=75`;
		const validate = (width: string) =>
			ImageOptimizerCache.validateParams(request, { url: photo, w: width, q: "75" }, productionConfig, false);

		if (!("errorMessage" in validate(w))) {
			// A width the optimizer serves never meets the proxy.
			expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: address(w) })).toBe(false);
			return;
		}
		expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: address(w) })).toBe(true);
		const response = await proxy(new NextRequest(address(w)));
		expect(response.status).toBe(308);
		const served = new URL(response.headers.get("location") ?? "").searchParams;
		expect(Object.fromEntries(served)).toEqual({ url: photo, w: expect.any(String), q: "75" });
		expect(validate(served.get("w") ?? "")).not.toHaveProperty("errorMessage");
	});

	// Owner GO 2026-09-26: the optimizer is no longer an image proxy for the whole internet.
	it.each([
		"https://example.com/photo.jpg",
		"https://cdn.maky.store.example.com/thumbnails/x.jpg",
		"http://cdn.maky.store/thumbnails/products/x.jpg",
	])("refuses %s", (url) => {
		expect(productionConfig.images.remotePatterns).not.toEqual(
			expect.arrayContaining([expect.objectContaining({ hostname: "*" })]),
		);
		const result = ImageOptimizerCache.validateParams(
			request,
			{ url, w: "640", q: "75" },
			productionConfig,
			false,
		);
		expect(result).toHaveProperty("errorMessage");
	});

	// The live shop's Saleor is self-hosted. A Saleor Cloud address is one anyone can open an instance
	// under, so the live optimizer must not fetch from there; a checkout that develops against such an
	// instance (`.env.example`) still has its images.
	describe("a Saleor Cloud host", () => {
		const SALEOR_CLOUD_URLS = [
			"https://someone.saleor.cloud/media/thumbnails/products/x.webp",
			"https://someone.media.saleor.cloud/thumbnails/products/x.webp",
			"https://eu.someone.saleor.cloud/media/x.png",
		];
		const validateWith = (configured: ReturnType<typeof resolveNextConfig>, url: string) =>
			ImageOptimizerCache.validateParams(
				request,
				{ url, w: "640", q: "75" },
				{
					...defaultConfig,
					...configured,
					images: { ...defaultConfig.images, ...(configured.images ?? {}) },
				} as unknown as Parameters<typeof ImageOptimizerCache.validateParams>[2],
				false,
			);

		it.each(SALEOR_CLOUD_URLS)("is refused on the live shop: %s", (url) => {
			expect(
				validateWith(
					resolveNextConfig(PHASE_PRODUCTION_BUILD, () => 0),
					url,
				),
			).toHaveProperty("errorMessage");
			expect(
				validateWith(
					resolveNextConfig(PHASE_PRODUCTION_SERVER, () => 0),
					url,
				),
			).toHaveProperty("errorMessage");
		});

		it.each(SALEOR_CLOUD_URLS)("is accepted in development and in the Dockerfile's build: %s", (url) => {
			expect(
				validateWith(
					resolveNextConfig(PHASE_DEVELOPMENT_SERVER, () => 1),
					url,
				),
			).not.toHaveProperty("errorMessage");

			vi.stubEnv("NEXT_OUTPUT", "standalone");
			try {
				expect(
					validateWith(
						resolveNextConfig(PHASE_PRODUCTION_BUILD, () => 0),
						url,
					),
				).not.toHaveProperty("errorMessage");
			} finally {
				vi.stubEnv("NEXT_OUTPUT", "");
			}
		});

		it("costs development none of the live shop's hosts", () => {
			const development = resolveNextConfig(PHASE_DEVELOPMENT_SERVER, () => 1);

			for (const url of PRODUCTION_IMAGE_URLS) {
				expect(validateWith(development, url), url).not.toHaveProperty("errorMessage");
			}
		});
	});

	// The preview of a product's video shows the still YouTube keeps of it, fetched by this server so the
	// shopper's browser never asks YouTube. The door is exactly that one path on that one host.
	describe("the still of a video", () => {
		const VIDEO = "D5lm_R-m3BA";
		const validate = (url: string) =>
			ImageOptimizerCache.validateParams(request, { url, w: "640", q: "75" }, productionConfig, false);

		it("is accepted at the address the page writes, through the exact 400 validation path", () => {
			const query = new URL(videoPosterSrc(VIDEO), "https://maky.store").searchParams;
			const result = ImageOptimizerCache.validateParams(
				request,
				{ url: query.get("url") ?? "", w: query.get("w") ?? "", q: query.get("q") ?? "" },
				productionConfig,
				false,
			);
			expect(result).not.toHaveProperty("errorMessage");
			expect(result).toMatchObject({ href: youtubeStillUrl(VIDEO), width: 640, quality: 75 });
		});

		it.each([
			["another still size", `https://i.ytimg.com/vi/${VIDEO}/maxresdefault.jpg`],
			["another path on the host", "https://i.ytimg.com/sb/x/storyboard.jpg"],
			["a path that climbs out of it", `https://i.ytimg.com/vi/${VIDEO}/../../x/hqdefault.jpg`],
			["a deeper path", `https://i.ytimg.com/vi/${VIDEO}/x/hqdefault.jpg`],
			["a query string", `https://i.ytimg.com/vi/${VIDEO}/hqdefault.jpg?x=1`],
			["plain http", `http://i.ytimg.com/vi/${VIDEO}/hqdefault.jpg`],
			["a look-alike host", `https://i.ytimg.com.example.com/vi/${VIDEO}/hqdefault.jpg`],
			["a user-info trick", `https://i.ytimg.com@example.com/vi/${VIDEO}/hqdefault.jpg`],
			["a sibling host", `https://s.ytimg.com/vi/${VIDEO}/hqdefault.jpg`],
		])("is not the door to %s", (_name, url) => {
			expect(validate(url)).toHaveProperty("errorMessage");
		});
	});

	// The photographs of a Kargo description, which CFM serves and the page asks of this optimizer
	// (`imageAttributes` in `src/lib/editorjs.ts`). The door is `/media/` on that host and nothing else.
	describe("a photograph CFM serves", () => {
		const PHOTO = "https://carfitmanager.com/media/kargo/ford-tourneo-courier-b460.jpg";
		const validate = (url: string, w = "1200") =>
			ImageOptimizerCache.validateParams(request, { url, w, q: "75" }, productionConfig, false);

		it("is accepted at the address the page writes, through the exact 400 validation path", () => {
			const html = parseEditorJSToHtml(
				JSON.stringify({ blocks: [{ type: "image", data: { file: { url: PHOTO } } }] }),
			)?.join("");
			const src = /src="([^"]+)"/.exec(html ?? "")?.[1]?.replaceAll("&amp;", "&") ?? "";
			const query = new URL(src, "https://maky.store").searchParams;
			const result = ImageOptimizerCache.validateParams(
				request,
				{ url: query.get("url") ?? "", w: query.get("w") ?? "", q: query.get("q") ?? "" },
				productionConfig,
				false,
			);
			expect(result).not.toHaveProperty("errorMessage");
			expect(result).toMatchObject({ href: PHOTO, width: 1200, quality: 75 });
		});

		it.each([
			["another path on the host", "https://carfitmanager.com/admin/logo.png"],
			["a path that climbs out of it", "https://carfitmanager.com/media/../admin/logo.png"],
			["a query string", `${PHOTO}?x=1`],
			["plain http", PHOTO.replace("https:", "http:")],
			["a look-alike host", "https://carfitmanager.com.example.com/media/a.jpg"],
			["a user-info trick", "https://carfitmanager.com@example.com/media/a.jpg"],
			["a sibling host", "https://www.carfitmanager.com/media/a.jpg"],
		])("is not the door to %s", (_name, url) => {
			expect(validate(url)).toHaveProperty("errorMessage");
		});
	});

	it("keeps the parser and exact Next pattern aligned with the provider media fixture", () => {
		const parsedMedia = readMedia(PROVIDER_PAGE_IMAGE.docs[0].layout[0].media);
		expect(parsedMedia.kind).toBe("ok");
		if (parsedMedia.kind !== "ok") return;

		// Filtered anyway, should a broad wildcard ever come back: it would hide the exact
		// regression this guard exists to catch — parser and optimizer origins drifting apart
		// while an unrelated wildcard still happens to admit the URL.
		const strictConfig = {
			...productionConfig,
			images: {
				...productionConfig.images,
				remotePatterns: productionConfig.images.remotePatterns.filter((pattern) => pattern.hostname !== "*"),
			},
		};
		const width = String(strictConfig.images.deviceSizes[0] ?? 640);
		const result = ImageOptimizerCache.validateParams(
			request,
			{ url: parsedMedia.media.url, w: width, q: "75" },
			strictConfig,
			false,
		);

		expect(result).not.toHaveProperty("errorMessage");
	});
});
