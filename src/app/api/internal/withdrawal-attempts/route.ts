import { connection, type NextRequest } from "next/server";
import { extractBearerToken, verifySecret } from "@/lib/api-auth";
import { attemptReport, decideAttempt } from "@/lib/withdrawal/notice/recovery";

/**
 * Confirmed withdrawal notices the CMS has not acknowledged, for the operator.
 *
 * Answers only with the revalidate secret, like the other internal routes; anyone else gets a plain
 * 404. The body holds counts, times, the identity of each notice and what a person should do. Never the
 * notice, a name, an address or an order. 200 when nothing needs a person, 503 when something does or
 * when the store could not be read.
 *
 *   GET                                       how many, how old, who has to act
 *   POST {"submissionId": "…", "decision": "retry" | "close"}   after a person looked at a held one
 */
export async function GET(request: NextRequest) {
	await connection();
	if (!verifySecret(extractBearerToken(request))) return notFound();
	const report = await attemptReport();
	return answer(report, report.attention.length === 0 ? 200 : 503);
}

export async function POST(request: NextRequest) {
	if (!verifySecret(extractBearerToken(request))) return notFound();
	const body = (await request.json().catch(() => null)) as Partial<Record<string, unknown>> | null;
	const { submissionId, decision } = body ?? {};
	if (typeof submissionId !== "string" || (decision !== "retry" && decision !== "close")) {
		return answer({ ok: false, reason: "submissionId and decision retry|close are required" }, 400);
	}
	const done = await decideAttempt(submissionId, decision);
	return answer(
		done ? { ok: true } : { ok: false, reason: "no held attempt with this id" },
		done ? 200 : 409,
	);
}

const notFound = () => new Response("Not Found", { status: 404 });
const answer = (body: unknown, status: number) =>
	Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
