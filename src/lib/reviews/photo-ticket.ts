import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFormsConnection } from "@/lib/forms/env";
import { reviewsMarket, type Capability } from "./markets";

/**
 * The address of one photo on this site. The CMS knows a photo only by its id and does not say what it belongs
 * to, so an address alone could not tell a photo of the bars from one of the set. The page that prints a photo
 * knows, and writes it into the address with a signature: the market and what was rated. Whoever opens the
 * address later, from an old page or a link, is measured by what is switched on at that moment.
 */
const PURPOSE = "maky/reviews-photo/v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Kind = "product" | "part" | "shop";

const kindOf = (subject: string): Kind =>
	subject === "shop" ? "shop" : subject.startsWith("part:") ? "part" : "product";

/** What has to be switched on for a photo of this kind to be shown. */
const NEEDS: Readonly<Record<Kind, readonly Capability[]>> = {
	product: ["reading", "photos"],
	part: ["parts", "photos"],
	shop: ["shop", "photos"],
};

function macOf(claim: string): Uint8Array | null {
	const connection = readFormsConnection();
	if (!connection) return null;
	const key = createHmac("sha256", connection.hmacSecret).update(PURPOSE, "utf8").digest();
	return new Uint8Array(
		createHmac("sha256", new Uint8Array(key)).update(claim, "utf8").digest().subarray(0, 16),
	);
}

/** `null` without a connection: then there are no photos to show either. */
export function photoTicket(id: string, subject: string, marketSlug: string): string | null {
	const claim = `${id}.${kindOf(subject)}.${marketSlug}`;
	const mac = macOf(claim);
	return mac && `${claim}.${Buffer.from(mac).toString("base64url")}`;
}

export interface PhotoClaim {
	readonly id: string;
	readonly market: string;
	readonly needs: readonly Capability[];
}

export function readPhotoTicket(ticket: string): PhotoClaim | null {
	const [id, kind, market, signature, ...rest] = ticket.split(".");
	if (!id || !kind || !market || !signature || rest.length || !UUID.test(id)) return null;
	const needs = Object.hasOwn(NEEDS, kind) ? NEEDS[kind as Kind] : null;
	const mac = macOf(`${id}.${kind}.${market}`);
	const given = new Uint8Array(Buffer.from(signature, "base64url"));
	if (!needs || !mac || given.length !== mac.length || !timingSafeEqual(given, mac)) return null;
	return reviewsMarket(market) ? { id, market, needs } : null;
}
