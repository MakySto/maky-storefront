import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";

/**
 * Values that leave the process and have to come back unread and unchanged: the reviewed notice and
 * the access to one case in the browser, and the confirmed notice on the disk.
 *
 * AES-256-GCM from Node, with a key derived for one purpose, so none can be used as another.
 * The key comes from the existing forms secret; rotating that secret makes unfinished attempts
 * unreadable, so they are settled first (docs/WITHDRAWAL_NOTICE_V3.md).
 */
export type SealPurpose = "review" | "attempt" | "case";

function keyFor(purpose: SealPurpose): Uint8Array {
	const secret = process.env.MAKY_FORMS_HMAC_SECRET?.trim();
	if (!secret) throw new Error("MAKY_FORMS_HMAC_SECRET is not set");
	return new Uint8Array(hkdfSync("sha256", secret, "", `maky.store withdrawal ${purpose} v1`, 32));
}

export function seal(purpose: SealPurpose, value: unknown): string {
	const iv = new Uint8Array(randomBytes(12));
	const cipher = createCipheriv("aes-256-gcm", keyFor(purpose), iv);
	const body = cipher.update(JSON.stringify(value), "utf8", "base64url") + cipher.final("base64url");
	return [Buffer.from(iv).toString("base64url"), cipher.getAuthTag().toString("base64url"), body].join(".");
}

/** `null` for anything this server did not seal for this purpose. */
export function unseal(purpose: SealPurpose, sealed: string): unknown {
	const [iv, tag, body, ...rest] = sealed.split(".");
	if (!iv || !tag || !body || rest.length > 0) return null;
	try {
		const tagBytes = new Uint8Array(Buffer.from(tag, "base64url"));
		if (tagBytes.length !== 16) return null;
		const decipher = createDecipheriv(
			"aes-256-gcm",
			keyFor(purpose),
			new Uint8Array(Buffer.from(iv, "base64url")),
		);
		decipher.setAuthTag(tagBytes);
		return JSON.parse(decipher.update(body, "base64url", "utf8") + decipher.final("utf8")) as unknown;
	} catch {
		return null;
	}
}
