import {
	loadWithdrawalOrderAction,
	loadWithdrawalOrderChoicesAction,
} from "@/app/[channel]/(main)/odstupenie-od-zmluvy/actions";
import { checkRateLimit } from "@/lib/auth/auth-rate-limit";
import { REVERSE_MAP } from "@/lib/channel-map";
import { type CaseAnswer, type CaseLinkAnswer } from "@/lib/withdrawal/case/case";
import {
	followCase,
	openCaseLink,
	readCaseCommand,
	readCaseProof,
	requestCaseLink,
} from "@/lib/withdrawal/case/service";
import {
	NOTICE_REQUEST_HEADER,
	readNoticeDraft,
	type ConfirmResult,
	type NoticeRequest,
	type PrepareResult,
	type RecoverResult,
} from "@/lib/withdrawal/notice/notice";
import {
	confirmNotice,
	prepareNotice,
	recoverNotice,
	reviewedAddress,
} from "@/lib/withdrawal/notice/service";
import { openNoticeSession, readNoticeSession } from "@/lib/withdrawal/notice/session";

/**
 * What the form of the `returns-v3` notice, and the page about an accepted one, ask the shop for.
 *
 * A route handler and not server actions, for two reasons a legal notice cannot do without. Next may
 * render the page again in the answer to an action, so a customer who was signed out meanwhile, or a
 * shop that cannot reach Saleor for a moment, would lose the form and the confirmation in it. And the
 * name of an action belongs to one build: a form left open during a release could not be sent.
 *
 * Everything arrives in the body of a POST and leaves in the answer, so nothing about a notice is
 * ever part of an address, and no address creates a notice by being opened. Everything a browser
 * sends is a claim: the market, the draft and the reference are checked again below this line.
 */

const WINDOW_MS = 15 * 60 * 1000;
/** A full draft of a hundred manual rows takes far less, and so does the sealed review of one. */
const MAX_BODY_CHARACTERS = 400_000;

/** Only the shop's own pages. The header cannot be added to a request from another site without asking first. */
function fromThisShop(request: Request): boolean {
	const site = request.headers.get("sec-fetch-site");
	const origin = request.headers.get("origin");
	if (request.headers.get(NOTICE_REQUEST_HEADER) !== "1") return false;
	if (site && site !== "same-origin") return false;
	return !origin || (URL.canParse(origin) && new URL(origin).host === request.headers.get("host"));
}

function limited(request: Request, action: string, limit: number): number | null {
	const ip =
		request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
		request.headers.get("x-real-ip") ||
		"unknown";
	const result = checkRateLimit(`withdrawal:${action}:${ip}`, { limit, windowMs: WINDOW_MS });
	if (result.allowed) return null;
	console.warn("[withdrawal] rate-limited", JSON.stringify({ action }));
	return result.retryAfterSeconds;
}

/** Compose the notice for review. Creates nothing. */
async function review(request: Request, channel: string, input: unknown): Promise<PrepareResult> {
	const draft = readNoticeDraft(input);
	if (!draft) return { status: "off" };
	const retryAfterSeconds = limited(request, "review", 60);
	if (retryAfterSeconds !== null) return { status: "blocked", retryAfterSeconds };
	return prepareNotice(draft, await openNoticeSession(channel));
}

/** The final confirmation. The two limits are the ones the previous form had. */
async function confirm(request: Request, channel: string, token: string): Promise<ConfirmResult> {
	const session = await readNoticeSession(channel);
	const address = reviewedAddress(token);
	// Without the browser's key the result could not be shown again after a lost answer.
	if (!session || !address) return { status: "reviewAgain", reason: "expired" };
	const retryAfterSeconds = limited(request, "ip", 12);
	if (retryAfterSeconds !== null) return { status: "blocked", retryAfterSeconds };
	const perAddress = checkRateLimit(`withdrawal:email:${address}`, { limit: 6, windowMs: WINDOW_MS });
	if (!perAddress.allowed) return { status: "blocked", retryAfterSeconds: perAddress.retryAfterSeconds };
	return confirmNotice(token, session);
}

/** The result of an attempt that was already confirmed. Works while the form itself is switched off. */
async function recover(
	request: Request,
	channel: string,
	reference: string,
	mode: "check" | "complete",
): Promise<RecoverResult> {
	const session = await readNoticeSession(channel);
	if (!session) return { status: "noAttempt" };
	const retryAfterSeconds = limited(request, "recover", 60);
	if (retryAfterSeconds !== null) return { status: "blocked", retryAfterSeconds };
	return recoverNotice(reference, mode, session);
}

/** The status of an accepted notice, after one optional answer of the customer. */
async function follow(
	request: Request,
	channel: string,
	proof: unknown,
	command: unknown,
): Promise<CaseAnswer | null> {
	const readProof = readCaseProof(proof);
	const readCommand = command === null ? null : readCaseCommand(command);
	if (!readProof || (command !== null && !readCommand)) return null;
	const retryAfterSeconds = limited(request, readCommand ? "answer" : "status", readCommand ? 20 : 120);
	if (retryAfterSeconds !== null) return { status: "blocked", retryAfterSeconds };
	return followCase(channel, readProof, readCommand);
}

/** A guessed link is as good as impossible; the limit only keeps the guessing away from the CMS. */
async function open(request: Request, channel: string, token: string): Promise<CaseAnswer> {
	const retryAfterSeconds = limited(request, "open", 20);
	return retryAfterSeconds === null ? openCaseLink(channel, token) : { status: "blocked", retryAfterSeconds };
}

async function sendLink(
	request: Request,
	channel: string,
	number: string,
	email: string,
): Promise<CaseLinkAnswer> {
	const retryAfterSeconds = limited(request, "link", 6);
	return retryAfterSeconds === null
		? requestCaseLink(channel, number, email)
		: { status: "blocked", retryAfterSeconds };
}

async function readBody(request: Request): Promise<Partial<Record<string, unknown>> | null> {
	if (!request.headers.get("content-type")?.startsWith("application/json")) return null;
	if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_CHARACTERS) return null;
	const text = await request.text();
	if (text.length > MAX_BODY_CHARACTERS) return null;
	try {
		const body: unknown = JSON.parse(text);
		return typeof body === "object" && body !== null ? body : null;
	} catch {
		return null;
	}
}

const refuse = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
	if (!fromThisShop(request)) return refuse(403);
	const body = await readBody(request);
	if (!body || typeof body.channel !== "string") return refuse(400);
	const { channel, reference, token, orderId } = body;
	const after = body.after ?? null;
	// The form exists on the Slovak market only.
	if (REVERSE_MAP[channel] !== "sk") return refuse(404);

	const answer = (value: unknown) => Response.json(value, { headers: { "Cache-Control": "no-store" } });
	switch (body.ask as NoticeRequest["ask"]) {
		case "review":
			return answer(await review(request, channel, body.draft));
		case "confirm":
			return typeof token === "string" ? answer(await confirm(request, channel, token)) : refuse(400);
		case "check":
		case "complete":
			return typeof reference === "string"
				? answer(await recover(request, channel, reference, body.ask === "complete" ? "complete" : "check"))
				: refuse(400);
		case "order":
			return typeof orderId === "string"
				? answer(await loadWithdrawalOrderAction(channel, orderId))
				: refuse(400);
		case "orders":
			return after === null || typeof after === "string"
				? answer(await loadWithdrawalOrderChoicesAction(channel, after))
				: refuse(400);
		case "case": {
			const followed = await follow(request, channel, body.proof, body.command ?? null);
			return followed ? answer(followed) : refuse(400);
		}
		case "openCase":
			return typeof token === "string" ? answer(await open(request, channel, token)) : refuse(400);
		case "caseLink":
			return typeof body.number === "string" && typeof body.email === "string"
				? answer(await sendLink(request, channel, body.number, body.email))
				: refuse(400);
		default:
			return refuse(400);
	}
}
