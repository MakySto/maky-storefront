import { type NoticeLinks, noticeDate, textLink } from "../notice/notice-parts";

export type CaseContact = Pick<NoticeLinks, "email" | "postalAddress">;

/** Everything a customer needs to send the goods with a carrier of their own. Asks for nothing. */
export function OwnCarrierSteps({
	submissionNumber,
	returnBy,
	contact,
}: {
	submissionNumber: string;
	returnBy: string | null;
	contact: CaseContact;
}) {
	return (
		<div className="text-text-primary space-y-3 text-sm" data-testid="own-carrier">
			<dl className="space-y-3">
				<div>
					<dt className="font-semibold">Adresa na vrátenie</dt>
					<dd className="break-words">{contact.postalAddress}</dd>
				</div>
				<div>
					<dt className="font-semibold">Označenie balíka</dt>
					<dd>
						Napíšte naň alebo doň číslo podania <strong>{submissionNumber}</strong>. Môžete použiť aj
						sprievodný lístok, nie je povinný.
					</dd>
				</div>
				<div>
					<dt className="font-semibold">Čo pribaliť</dt>
					<dd>
						Vracaný tovar a príslušenstvo, ktoré k nemu patrí. Zabaľte ho tak, aby sa cestou nepoškodil.
						Pôvodný obal nie je podmienkou.
					</dd>
				</div>
				<div>
					<dt className="font-semibold">Dôkaz o odoslaní</dt>
					<dd>
						Podací lístok si odložte a jeho fotografiu nám pošlite na{" "}
						<a className={`${textLink} break-all`} href={`mailto:${contact.email}`}>
							{contact.email}
						</a>
						. Do predmetu napíšte {submissionNumber}. S vrátením platby potom nemusíme čakať, kým balík príde.
					</dd>
				</div>
				<div>
					<dt className="font-semibold">Dokedy</dt>
					<dd>
						{returnBy ? `Najneskôr ${noticeDate(returnBy)}.` : "Najneskôr do 14 dní od odstúpenia."} Na
						schválenie nečakajte.
					</dd>
				</div>
			</dl>
		</div>
	);
}
