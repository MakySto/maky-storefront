import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";

/**
 * Values that leave the process and have to come back unread and unchanged: the reviewed notice and
 * the access to one case in the browser, and the confirmed notice on the disk.
 *
 * AES-256-GCM from Node, with a key derived for one purpose, so none can be used as another.
 * The key comes from the existing forms secret. While that secret is being replaced, the one before it
 * stays in `MAKY_FORMS_HMAC_SECRET_PREVIOUS`: it opens what was sealed with it and seals nothing new,
 * so a notice confirmed before the change is still finished after it (docs/WITHDRAWAL_NOTICE_V3.md).
 */
export type SealPurpose = "review" | "attempt" | "case";

function keyFor(purpose: SealPurpose, secret = process.env.MAKY_FORMS_HMAC_SECRET?.trim()): Uint8Array {
	if (!secret) throw new Error("MAKY_FORMS_HMAC_SECRET is not set");
	return new Uint8Array(hkdfSync("sha256", secret, "", `maky.store withdrawal ${purpose} v1`, 32));
}

export function seal(purpose: SealPurpose, value: unknown): string {
	const iv = new Uint8Array(randomBytes(12));
	const cipher = createCipheriv("aes-256-gcm", keyFor(purpose), iv);
	const body = cipher.update(JSON.stringify(value), "utf8", "base64url") + cipher.final("base64url");
	return [Buffer.from(iv).toString("base64url"), cipher.getAuthTag().toString("base64url"), body].join(".");
}

/** The value, and whether only the previous secret could open it. `null` for anything not sealed here. */
export function unsealWithAge(
	purpose: SealPurpose,
	sealed: string,
): { readonly value: unknown; readonly previousKey: boolean } | null {
	const current = open(sealed, keyFor(purpose));
	if (current) return { ...current, previousKey: false };
	const previous = process.env.MAKY_FORMS_HMAC_SECRET_PREVIOUS?.trim();
	const older = previous ? open(sealed, keyFor(purpose, previous)) : null;
	return older && { ...older, previousKey: true };
}

/** `null` for anything this server did not seal for this purpose. */
export const unseal = (purpose: SealPurpose, sealed: string): unknown =>
	unsealWithAge(purpose, sealed)?.value ?? null;

function open(sealed: string, key: Uint8Array): { readonly value: unknown } | null {
	const [iv, tag, body, ...rest] = sealed.split(".");
	if (!iv || !tag || !body || rest.length > 0) return null;
	try {
		const tagBytes = new Uint8Array(Buffer.from(tag, "base64url"));
		if (tagBytes.length !== 16) return null;
		const decipher = createDecipheriv("aes-256-gcm", key, new Uint8Array(Buffer.from(iv, "base64url")));
		decipher.setAuthTag(tagBytes);
		return {
			value: JSON.parse(decipher.update(body, "base64url", "utf8") + decipher.final("utf8")) as unknown,
		};
	} catch {
		return null;
	}
}
