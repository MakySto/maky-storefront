import { useCallback, useEffect, useRef, useState } from "react";
import {
	type CaseAction,
	type CaseAnswer,
	type CaseCommand,
	type CaseProof,
	type WithdrawalCase,
} from "@/lib/withdrawal/case/case";
import { askShop } from "../notice/notice-api";

export type CaseProblem = Exclude<CaseAnswer, { status: "ok" }> & {
	/** Whether the customer's own answer ended like this, not just a look at the status. */
	readonly answering: boolean;
};

export interface CaseState {
	/** `null` until the shop first answered, and for good when it never did. */
	readonly cases: readonly WithdrawalCase[] | null;
	readonly problem: CaseProblem | null;
	readonly busy: boolean;
}

/**
 * The status of the cases that this proof opens, and the customer's answers to them.
 *
 * An answer whose result was lost is sent again under its first id, so pressing the button twice, or
 * once more after an error, can never make two of them.
 */
export function useCase(channel: string, proof: CaseProof) {
	const [state, setState] = useState<CaseState>({ cases: null, problem: null, busy: true });
	const proofKey = JSON.stringify(proof);
	const unanswered = useRef<{ readonly key: string; readonly command: CaseCommand } | null>(null);
	const working = useRef(false);

	const ask = useCallback(
		(command: CaseCommand | null): Promise<CaseAnswer> =>
			askShop<CaseAnswer>(channel, {
				ask: "case",
				proof: JSON.parse(proofKey) as CaseProof,
				command,
			}).catch((): CaseAnswer => ({ status: "unavailable" })),
		[channel, proofKey],
	);

	const show = (answer: CaseAnswer, answering: boolean) =>
		setState((before) =>
			answer.status === "ok"
				? { cases: answer.cases, problem: null, busy: false }
				: { cases: before.cases, problem: { ...answer, answering }, busy: false },
		);

	useEffect(() => {
		let current = true;
		void ask(null).then((answer) => {
			if (current) show(answer, false);
		});
		return () => {
			current = false;
		};
	}, [ask]);

	const run = async (command: CaseCommand | null): Promise<CaseAnswer | null> => {
		if (working.current) return null;
		working.current = true;
		setState((before) => ({ ...before, busy: true }));
		const answer = await ask(command);
		if (answer.status === "changed") {
			// The offer or the case is different by now: show it as it is, next to the reason.
			const fresh = await ask(null);
			if (fresh.status === "ok") show(fresh, false);
		}
		show(answer, command !== null);
		working.current = false;
		return answer;
	};

	return {
		...state,
		reload: () => run(null),
		answer: async (submissionNumber: string, action: CaseAction): Promise<CaseAnswer | null> => {
			const key = JSON.stringify([submissionNumber, action]);
			if (unanswered.current?.key !== key) {
				unanswered.current = {
					key,
					command: { requestId: crypto.randomUUID(), submissionNumber, action },
				};
			}
			const answer = await run(unanswered.current.command);
			if (answer && answer.status !== "unavailable" && answer.status !== "blocked") unanswered.current = null;
			return answer;
		},
	};
}
