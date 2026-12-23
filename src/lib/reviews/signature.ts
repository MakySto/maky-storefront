import { createHmac } from "node:crypto";

/**
 * The signature of a reviews-v1 operation (contract: README, "Podpísané operácie").
 *
 * The key is derived from the secret the forms already share with the CMS, under a purpose of its own, so no
 * new secret has to travel between the servers and a signature of one kind never opens the other. The
 * operation and the idempotency key are inside the signature: a captured request cannot be replayed under
 * another operation or as another attempt.
 */
const PURPOSE = "maky/reviews/v1";

export function signReviewsRequest(
	secret: string,
	{
		timestamp,
		operation,
		idempotencyKey,
		rawBody,
	}: { timestamp: string; operation: string; idempotencyKey: string; rawBody: string },
): string {
	const key = createHmac("sha256", secret).update(PURPOSE, "utf8").digest();
	return createHmac("sha256", new Uint8Array(key))
		.update(`${timestamp}.${operation}.${idempotencyKey}.`, "utf8")
		.update(rawBody, "utf8")
		.digest("hex");
}
