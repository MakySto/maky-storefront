import { type OwnQuestion } from "./contract/types.generated";

export interface Proposal {
	readonly text: string;
	/** Which wording this is. Consent is given to one of them, never to whatever stands there later. */
	readonly revision: number;
}

/**
 * The wording a customer is asked to agree to. A proposal without its revision cannot be agreed to safely, so
 * it is not offered at all.
 */
export function proposalOf(question: OwnQuestion): Proposal | null {
	const { proposal, proposalRevision: revision } = question;
	return proposal && revision ? { text: proposal, revision } : null;
}
