"use client";

import { useFragment, WITHDRAWAL_FRAGMENT } from "../fragment";
import { CaseCard } from "./case-card";
import { type CaseContact } from "./own-carrier";
import { useCase } from "./use-case";

interface OrderCasesProps {
	readonly channel: string;
	readonly orderId: string;
	readonly contact: CaseContact;
}

/**
 * The withdrawals sent from this order, in its detail. They load after the page: the detail of an
 * order never waits for the CMS, and an order without a withdrawal shows nothing.
 */
export function OrderCases(props: OrderCasesProps) {
	const formOpen = useFragment().startsWith(WITHDRAWAL_FRAGMENT);
	// The form may have just sent a notice, so the way back from it loads the cases again.
	return formOpen ? null : <Cases {...props} />;
}

function Cases({ channel, orderId, contact }: OrderCasesProps) {
	const { answer, busy, cases, problem } = useCase(channel, { kind: "account", orderId });
	if (!cases?.length) return null;
	return (
		<section aria-label="Odstúpenia k tejto objednávke" className="space-y-4" data-testid="order-cases">
			{cases.map((item) => (
				<CaseCard
					key={item.submissionNumber}
					item={item}
					contact={contact}
					busy={busy}
					problem={problem}
					onAct={(action) => void answer(item.submissionNumber, action)}
				/>
			))}
		</section>
	);
}
