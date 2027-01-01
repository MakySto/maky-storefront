import "server-only";
import { cookies } from "next/headers";
import { askCase, askCaseLink, type VerifiedCaseProof } from "@/lib/forms/withdrawal-case-client";
import { legalLocaleFor } from "@/lib/legal/locale";
import { loadOwnedOrder } from "../account-orders";
import { withdrawalCasesOn } from "../contract";
import { readAttempt } from "../notice/attempt-store";
import { seal, unseal } from "../notice/sealed";
import { readNoticeSession } from "../notice/session";
import {
	readPickupDraft,
	type CaseAction,
	type CaseAnswer,
	type CaseCommand,
	type CaseLinkAnswer,
	type CaseProof,
} from "./case";

/**
 * Following one accepted notice. The browser says which case it means; whether it may see it is
 * decided here and once more in the CMS, on every single request.
 */

export const servesCases = (channel: string): boolean =>
	withdrawalCasesOn() && legalLocaleFor(channel) === "sk";

/**
 * The link from the e-mail, after the customer opened it. Only the shop's server can read it, scripts
 * and other sites cannot, and it is sent to one address only. The CMS decides whether it still works.
 */
const COOKIE = "maky_withdrawal_case";
const COOKIE_PATH = "/api/withdrawal";
const COOKIE_SECONDS = 24 * 60 * 60;
const TOKEN = /^[0-9a-f]{64}$/;

async function readLinkToken(): Promise<string | null> {
	const sealed = (await cookies()).get(COOKIE)?.value;
	const token = sealed ? unseal("case", sealed) : null;
	return typeof token === "string" && TOKEN.test(token) ? token : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const isText = (value: unknown): value is string => typeof value === "string";
const fieldsOf = (value: unknown): Partial<Record<string, unknown>> | null =>
	typeof value === "object" && value !== null ? value : null;

export function readCaseProof(input: unknown): CaseProof | null {
	const proof = fieldsOf(input);
	if (proof?.kind === "link") return { kind: "link" };
	if (proof?.kind === "attempt" && isText(proof.reference) && UUID.test(proof.reference)) {
		return { kind: "attempt", reference: proof.reference };
	}
	if (proof?.kind === "account" && isText(proof.orderId) && proof.orderId.length <= 256) {
		return { kind: "account", orderId: proof.orderId };
	}
	return null;
}

function readAction(input: unknown): CaseAction | null {
	const action = fieldsOf(input);
	if (action?.type === "decideQuote") {
		const { decision, digest } = action;
		if (decision !== "accepted" && decision !== "declined") return null;
		return isText(digest) && TOKEN.test(digest) ? { type: "decideQuote", decision, digest } : null;
	}
	const address = fieldsOf(action?.address);
	if (action?.type !== "requestPickup" || !address) return null;
	const { city, street, zip } = address;
	const { note, phone } = action;
	if (
		![city, street, zip, note ?? "", phone ?? ""].every((value) => isText(value) && value.length <= 5_000)
	) {
		return null;
	}
	const read = readPickupDraft({ city, street, zip, note: note ?? "", phone: phone ?? "" } as Parameters<
		typeof readPickupDraft
	>[0]);
	return read.ok ? read.action : null;
}

/** `null` for a command that this shop's own page could not have made. */
export function readCaseCommand(input: unknown): CaseCommand | null {
	const command = fieldsOf(input);
	const action = readAction(command?.action);
	const { requestId, submissionNumber } = command ?? {};
	return action &&
		isText(requestId) &&
		UUID.test(requestId) &&
		isText(submissionNumber) &&
		/^ODS-\d{4}-\d{6}$/.test(submissionNumber)
		? { action, requestId, submissionNumber }
		: null;
}

async function verify(
	channel: string,
	proof: CaseProof,
): Promise<VerifiedCaseProof | "denied" | "unavailable"> {
	switch (proof.kind) {
		case "attempt": {
			const session = await readNoticeSession(channel);
			const attempt = session && (await readAttempt(session.browser, proof.reference).catch(() => null));
			if (!attempt || attempt.channel !== channel || attempt.user !== session.user) return "denied";
			return { kind: "attempt", submissionId: attempt.submissionId, requestSha256: attempt.requestSha256 };
		}
		case "account": {
			// Saleor says whose order it is, now and not when the notice was sent.
			const owned = await loadOwnedOrder(channel, proof.orderId);
			if (owned.status === "unavailable") return "unavailable";
			return owned.status === "ok" ? { kind: "account", saleorOrderId: owned.order.id } : "denied";
		}
		case "link": {
			const token = await readLinkToken();
			return token ? { kind: "link", token } : "denied";
		}
	}
}

export async function followCase(
	channel: string,
	proof: CaseProof,
	command: CaseCommand | null,
): Promise<CaseAnswer> {
	if (!servesCases(channel)) return { status: "off" };
	const verified = await verify(channel, proof);
	return typeof verified === "string" ? { status: verified } : askCase(verified, command);
}

/** Exchanges the link for the cookie, once the CMS confirms it. Changes nothing in the case. */
export async function openCaseLink(channel: string, token: string): Promise<CaseAnswer> {
	if (!servesCases(channel)) return { status: "off" };
	if (!TOKEN.test(token)) return { status: "denied" };
	const answer = await askCase({ kind: "link", token }, null);
	if (answer.status === "ok") {
		(await cookies()).set(COOKIE, seal("case", token), {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "strict",
			path: COOKIE_PATH,
			maxAge: COOKIE_SECONDS,
		});
	}
	return answer;
}

export async function requestCaseLink(
	channel: string,
	number: string,
	email: string,
): Promise<CaseLinkAnswer> {
	if (!servesCases(channel)) return { status: "off" };
	const submissionNumber = number.replace(/\s/g, "").toUpperCase();
	const address = email.trim();
	if (!/^ODS-\d{4}-\d{6}$/.test(submissionNumber) || !/^\S+@\S+\.\S+$/.test(address)) {
		return { status: "invalid" };
	}
	return askCaseLink(submissionNumber, address);
}
