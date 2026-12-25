import "server-only";
import { formsTimestampSeconds } from "../withdrawal/contract";
import { missingFormsSettings, readFormsConnection } from "./env";
import { signFormsRequest } from "./signature";

/** An answer in JSON with its status, or why there is none. */
export type SignedAnswer =
	| { readonly status: number; readonly body: unknown }
	/** Nothing was sent, because this process has no way to the CMS. Names settings, never values. */
	| { readonly status: null; readonly notSent: true; readonly reason: string }
	/** Sent, and what became of it is not known. */
	| { readonly status: null; readonly notSent: false; readonly reason: string };

/** The body as text, or `null` when it is longer than any answer of the contract. */
async function readBounded(response: Response, maxBytes: number): Promise<string | null> {
	const reader = response.body?.getReader();
	if (!reader) return "";
	const decoder = new TextDecoder();
	let size = 0;
	let text = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return text + decoder.decode();
		size += value.byteLength;
		if (size > maxBytes) {
			await reader.cancel();
			return null;
		}
		text += decoder.decode(value, { stream: true });
	}
}

/**
 * One signed request to the CMS: Cloudflare Access, HMAC over timestamp and body, no redirects, no
 * cache. It takes finished bytes and never repeats itself; what an answer means is for the caller.
 */
export async function postSigned(
	path: string,
	requestId: string,
	rawBody: string,
	maxResponseBytes: number,
): Promise<SignedAnswer> {
	const connection = readFormsConnection();
	if (!connection) {
		return { status: null, notSent: true, reason: `missing ${missingFormsSettings().join(", ")}` };
	}
	const lost = (reason: string): SignedAnswer => ({ status: null, notSent: false, reason });

	const timestamp = formsTimestampSeconds();
	let response: Response;
	let text: string | null;
	try {
		response = await fetch(`${connection.baseUrl}${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json",
				"CF-Access-Client-Id": connection.accessClientId,
				"CF-Access-Client-Secret": connection.accessClientSecret,
				"X-Maky-Forms-Timestamp": timestamp,
				"X-Maky-Forms-Submission-Id": requestId,
				"X-Maky-Forms-Signature": signFormsRequest(connection.hmacSecret, timestamp, rawBody),
			},
			body: rawBody,
			// Cloudflare Access refuses with a redirect to a sign-in page. Following it would hand us HTML.
			redirect: "manual",
			signal: AbortSignal.timeout(connection.timeoutMs),
			cache: "no-store",
		});
		// The time limit covers the body too: a body that never ends is not an answer.
		text = await readBounded(response, maxResponseBytes);
	} catch (error) {
		return lost(error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network");
	}
	if (text === null) return lost("answer too long");
	try {
		return { status: response.status, body: JSON.parse(text) as unknown };
	} catch {
		return lost(`HTTP ${response.status} without JSON`);
	}
}

/** The code of an error answer of the CMS. */
export const errorCodeOf = (body: unknown): string | null => {
	const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
	return typeof code === "string" ? code : null;
};
