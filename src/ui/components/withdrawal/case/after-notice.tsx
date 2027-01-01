"use client";

import { type WithdrawalCase } from "@/lib/withdrawal/case/case";
import { textLink } from "../notice/notice-parts";
import { CaseProblemNote, ReturnWays } from "./case-card";
import { type CaseContact } from "./own-carrier";
import { PickupProgress } from "./pickup";
import { useCase } from "./use-case";

/**
 * What the customer may do right after the notice was accepted. Everything here is optional, and
 * nothing here can take the confirmation away: when the status is off or does not answer, the way
 * with an own carrier stays and the question about a pickup goes by e-mail.
 */
export function AfterNotice({
	channel,
	reference,
	submissionNumber,
	contact,
	statusHref,
}: {
	channel: string;
	reference: string;
	submissionNumber: string;
	contact: CaseContact;
	statusHref: string;
}) {
	const { answer, busy, cases, problem } = useCase(channel, { kind: "attempt", reference });
	const item: WithdrawalCase | undefined = cases?.find((one) => one.submissionNumber === submissionNumber);
	const pickup = item?.pickup ?? null;
	// Asked by e-mail only when it is certain that it cannot be asked here.
	const byEmail = !busy && (!pickup || (pickup.state === "none" && !pickup.open));
	const act = (action: Parameters<typeof answer>[1]) => void answer(submissionNumber, action);

	return (
		<section
			aria-label="Čo bude ďalej"
			className="text-text-primary space-y-4 text-sm"
			data-testid="after-notice"
		>
			<h4 className="text-base font-semibold">Čo bude ďalej</h4>
			<p>
				Podanie je hotové a stránku môžete zavrieť. Tovar môžete poslať vlastným dopravcom alebo nás požiadať
				o cenu zvozu. Vybrať si nemusíte hneď.
			</p>
			{problem?.answering ? <CaseProblemNote problem={problem} /> : null}
			{pickup ? (
				<PickupProgress pickup={pickup} contact={contact} busy={busy} heading="h4" onDecide={act} />
			) : null}
			<ReturnWays
				submissionNumber={submissionNumber}
				returnBy={item?.returnBy ?? null}
				contact={contact}
				busy={busy}
				pickup={pickup}
				onAct={act}
			/>
			{byEmail ? (
				<p>
					O cenu zvozu nás môžete požiadať na{" "}
					<a className={`${textLink} break-all`} href={`mailto:${contact.email}`}>
						{contact.email}
					</a>
					. Uveďte číslo podania a adresu vyzdvihnutia.
				</p>
			) : null}
			<p>
				Stav podania nájdete aj neskôr{" "}
				<a className={textLink} href={statusHref}>
					na stránke Stav odstúpenia
				</a>
				.
			</p>
		</section>
	);
}
